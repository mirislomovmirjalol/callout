//! Windows: embeds the icon, the version and a manifest into callout.exe.
fn main() {
    println!("cargo:rerun-if-changed=windows/callout.rc");
    println!("cargo:rerun-if-changed=windows/callout.manifest");
    println!("cargo:rerun-if-changed=assets/icon/callout.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let _ = embed_resource::compile("windows/callout.rc", embed_resource::NONE);
    }
}
