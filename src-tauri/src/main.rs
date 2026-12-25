#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Quarto から、図の変換だけを頼まれたとき。窓は開かない。
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "--rsvg-convert") {
        std::process::exit(fude_lib::convert_figure(&args[1..]));
    }
    fude_lib::run()
}
