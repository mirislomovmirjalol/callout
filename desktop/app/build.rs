//! Windows: embeds the icon and version into callout.exe. GPUI embeds the manifest (DPI, Common Controls); a second one fails the link.
fn main() {
    println!("cargo:rerun-if-changed=windows/callout.rc");
    println!("cargo:rerun-if-changed=assets/icon/callout.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let _ = embed_resource::compile("windows/callout.rc", embed_resource::NONE);
    }
}
