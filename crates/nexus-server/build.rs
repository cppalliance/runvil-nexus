//! Declares build rerun triggers for embedded SPA assets, field guide outputs, and migrations.

fn main() {
    println!("cargo::rerun-if-changed=../../ui/dist");
    println!("cargo::rerun-if-changed=../../ui/hero.jpg");
    println!("cargo::rerun-if-changed=../../migrations");
}
