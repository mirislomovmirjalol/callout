//! SDP munging for low-latency voice: tune the Opus fmtp line and ask for 10 ms packets. A line for line port of
//! web/src/lib/call/sdp.ts; everything else in the SDP is left alone.

const OPUS_PARAMS: [(&str, &str); 7] = [
    ("minptime", "10"),
    ("useinbandfec", "1"),
    ("usedtx", "0"),
    ("stereo", "0"),
    ("sprop-stereo", "0"),
    ("maxaveragebitrate", "40000"),
    ("cbr", "0"),
];

fn tune_fmtp(existing: &str) -> String {
    // Insertion order is kept, like a JS Map.
    let mut params: Vec<(String, String)> = Vec::new();
    let set = |params: &mut Vec<(String, String)>, k: &str, v: &str| match params.iter_mut().find(|(key, _)| key == k) {
        Some(entry) => entry.1 = v.to_owned(),
        None => params.push((k.to_owned(), v.to_owned())),
    };
    for part in existing.split(';') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        match part.split_once('=') {
            Some((k, v)) => set(&mut params, k, v),
            None => set(&mut params, part, ""),
        }
    }
    for (k, v) in OPUS_PARAMS {
        set(&mut params, k, v);
    }
    params
        .iter()
        .map(|(k, v)| if v.is_empty() { k.clone() } else { format!("{k}={v}") })
        .collect::<Vec<_>>()
        .join(";")
}

/// The payload type of `a=rtpmap:<pt> opus/48000`.
fn opus_payload_type(line: &str) -> Option<&str> {
    let rest = line.strip_prefix("a=rtpmap:")?;
    let (pt, codec) = rest.split_once(' ')?;
    if !pt.bytes().all(|b| b.is_ascii_digit()) || pt.is_empty() {
        return None;
    }
    codec.to_ascii_lowercase().starts_with("opus/48000").then_some(pt)
}

fn munge_audio_section(section: &[String]) -> Vec<String> {
    let mut out: Vec<String> = section.to_vec();
    if let Some((index, pt)) = out.iter().enumerate().find_map(|(i, l)| opus_payload_type(l).map(|pt| (i, pt.to_owned()))) {
        let prefix = format!("a=fmtp:{pt} ");
        match out.iter().position(|l| l.starts_with(&prefix)) {
            Some(f) => out[f] = format!("{prefix}{}", tune_fmtp(&out[f][prefix.len()..])),
            None => out.insert(index + 1, format!("{prefix}{}", tune_fmtp(""))),
        }
    }
    if !out.iter().any(|l| l.starts_with("a=ptime:")) {
        out.push("a=ptime:10".into());
    }
    if !out.iter().any(|l| l.starts_with("a=maxptime:")) {
        out.push("a=maxptime:10".into());
    }
    out
}

pub fn munge_opus_sdp(sdp: &str) -> String {
    let mut lines: Vec<&str> = sdp.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }
    let mut result: Vec<String> = Vec::new();
    let mut section: Option<Vec<String>> = None;
    for line in lines {
        if line.starts_with("m=") {
            if let Some(s) = section.take() {
                result.extend(munge_audio_section(&s));
            }
            if line.starts_with("m=audio") {
                section = Some(vec![line.to_owned()]);
                continue;
            }
        }
        match section.as_mut() {
            Some(s) => s.push(line.to_owned()),
            None => result.push(line.to_owned()),
        }
    }
    if let Some(s) = section.take() {
        result.extend(munge_audio_section(&s));
    }
    result.join("\r\n") + "\r\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    const SDP: &str = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 63\r\nc=IN IP4 0.0.0.0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\na=rtpmap:63 red/48000/2\r\n";

    #[test]
    fn tunes_opus_and_adds_ptime() {
        let out = munge_opus_sdp(SDP);
        assert!(out.contains("a=fmtp:111 minptime=10;useinbandfec=1;usedtx=0;stereo=0;sprop-stereo=0;maxaveragebitrate=40000;cbr=0\r\n"), "{out}");
        assert!(out.ends_with("a=ptime:10\r\na=maxptime:10\r\n"));
        assert!(out.starts_with("v=0\r\n"));
    }

    #[test]
    fn adds_a_missing_fmtp_and_keeps_other_sections() {
        let sdp = "v=0\r\nm=audio 9 RTP/AVP 111\r\na=rtpmap:111 opus/48000/2\r\nm=video 9 RTP/AVP 96\r\na=rtpmap:96 VP8/90000\r\n";
        let out = munge_opus_sdp(sdp);
        assert!(out.contains("a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1"), "{out}");
        assert!(out.contains("m=video 9 RTP/AVP 96\r\na=rtpmap:96 VP8/90000\r\n"));
        assert_eq!(out.matches("a=ptime:10").count(), 1);
    }

    #[test]
    fn existing_ptime_is_kept() {
        let out = munge_opus_sdp("v=0\r\nm=audio 9 RTP/AVP 111\r\na=rtpmap:111 opus/48000/2\r\na=ptime:20\r\n");
        assert!(!out.contains("a=ptime:10"));
        assert!(out.contains("a=ptime:20"));
        assert!(out.contains("a=maxptime:10"));
    }
}
