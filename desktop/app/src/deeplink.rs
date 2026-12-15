//! `callout://join?...` links and "only one Callout runs": the first instance listens on a localhost-only port;
//! a second start hands its link (or a request to show the window) to it and exits.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    time::Duration,
};

pub const PORT: u16 = 47_653;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Incoming {
    Link(String),
    Show,
}

/// Parses one line received from the socket; anything else is dropped.
pub fn parse_line(line: &str) -> Option<Incoming> {
    let l = line.trim();
    if l == "SHOW" {
        Some(Incoming::Show)
    } else if l.starts_with("callout://") && l.len() < 4096 {
        Some(Incoming::Link(l.to_string()))
    } else {
        None
    }
}

pub enum Role {
    /// We are the only instance; keep this for the life of the process.
    First,
    /// Another instance got our request; exit now.
    Second,
}

fn addr() -> SocketAddr {
    SocketAddr::from((Ipv4Addr::LOCALHOST, PORT))
}

/// Becomes the first instance or forwards to it. `forward` is what a second start wants the first to do.
pub fn claim(forward: Incoming, on_incoming: impl Fn(Incoming) + Send + 'static) -> Role {
    match TcpListener::bind(addr()) {
        Ok(listener) => {
            std::thread::Builder::new()
                .name("single-instance".into())
                .spawn(move || {
                    for stream in listener.incoming().flatten() {
                        // Local peers only: the listener is bound to 127.0.0.1.
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let mut line = String::new();
                        if BufReader::new(stream.take(4096)).read_line(&mut line).is_ok()
                            && let Some(i) = parse_line(&line)
                        {
                            on_incoming(i);
                        }
                    }
                })
                .ok();
            Role::First
        }
        Err(_) => {
            let msg = match forward {
                Incoming::Link(l) => format!("{l}\n"),
                Incoming::Show => "SHOW\n".to_string(),
            };
            match TcpStream::connect_timeout(&addr(), Duration::from_millis(800)).and_then(|mut s| s.write_all(msg.as_bytes())) {
                Ok(()) => Role::Second,
                // Port taken by something else: run anyway rather than refusing to start.
                Err(_) => Role::First,
            }
        }
    }
}

/// Windows: registers the URL scheme for the current user on every start (no admin needed).
/// macOS gets it from Info.plist; Linux from the .desktop file.
pub fn register_scheme() {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let Ok(exe) = std::env::current_exe() else { return };
        let exe = exe.display().to_string();
        let run = |args: &[&str]| {
            let _ = std::process::Command::new("reg").args(args).creation_flags(0x0800_0000).status();
        };
        let key = r"HKCU\Software\Classes\callout";
        run(&["add", key, "/ve", "/d", "URL:Callout", "/f"]);
        run(&["add", key, "/v", "URL Protocol", "/d", "", "/f"]);
        run(&["add", &format!(r"{key}\DefaultIcon"), "/ve", "/d", &format!("\"{exe}\",0"), "/f"]);
        run(&["add", &format!(r"{key}\shell\open\command"), "/ve", "/d", &format!("\"{exe}\" \"%1\""), "/f"]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_filtered() {
        assert_eq!(parse_line("SHOW\n"), Some(Incoming::Show));
        assert_eq!(parse_line("callout://join?space=a\r\n"), Some(Incoming::Link("callout://join?space=a".into())));
        assert_eq!(parse_line("https://example.com"), None);
        assert_eq!(parse_line(""), None);
    }
}
