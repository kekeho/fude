//! AI に頼む。手元のコマンド（Claude Code、Codex、Antigravity）か、各社の API を使う。どれを使うかは、本人が設定で選ぶ。
//! どこに頼んでも、道具は使わせず、渡した文章だけを読ませ、決めた形（JSON Schema）の JSON で答えてもらう。

use crate::http::{send, Reply, Request};
use crate::lang::say;
use crate::tools::Running;
#[cfg(desktop)]
use crate::tools::{find, run};
use serde::Serialize;
use serde_json::{json, Value};
#[cfg(desktop)]
use std::path::PathBuf;
#[cfg(desktop)]
use std::process::Command;

pub struct Job<'a> {
    pub system: &'a str,
    pub prompt: &'a str,
    pub schema: &'a str,
}

const COMMANDS: [&str; 3] = ["claude", "codex", "agy"];
const APIS: [&str; 3] = ["anthropic", "openai", "google"];

/// この端末で使えるもの。
#[derive(Serialize)]
pub struct State {
    /// 入っているコマンド。iPhone と iPad では、いつも空。
    commands: Vec<&'static str>,
    /// 鍵を登録してある API。鍵そのものは、画面の側に渡さない。
    keys: Vec<&'static str>,
}
pub fn state() -> State {
    #[cfg(desktop)]
    let commands = COMMANDS.into_iter().filter(|c| program(c).is_some()).collect();
    #[cfg(not(desktop))]
    let commands = COMMANDS.into_iter().filter(|_| false).collect();
    State { commands, keys: APIS.into_iter().filter(|a| key(a).is_some()).collect() }
}

// ───── 鍵 ─────

const SERVICE: &str = "fude.ai";
fn key(api: &str) -> Option<String> {
    #[cfg(debug_assertions)]
    if let Ok(key) = std::env::var("FUDE_AI_KEY") {
        return Some(key);
    }
    crate::secrets::get(SERVICE, api)
}
/// 端末のキーチェーンにしまう。`None` なら消す。
pub fn keep_key(api: &str, key: Option<&str>) -> Result<(), String> {
    if !APIS.contains(&api) {
        return Err(api.into());
    }
    match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) if k.chars().any(|c| c.is_whitespace() || c.is_control()) => Err(say("API キーに空白や改行が入っています", "The API key contains spaces or line breaks").into()),
        Some(k) => crate::secrets::set(SERVICE, api, k),
        None => crate::secrets::remove(SERVICE, api),
    }
}

// ───── 頼む ─────

/// 答えの JSON を返す。
pub fn ask(running: &Running, via: &str, model: &str, job: &Job) -> Result<String, String> {
    if APIS.contains(&via) {
        return ask_api(running, via, model, job);
    }
    #[cfg(desktop)]
    if COMMANDS.contains(&via) {
        return ask_command(running, via, model, job);
    }
    Err(say("使用する AI を、設定で選択してください", "Choose which AI to use in Settings").into())
}

/// 文章で返ってきた答えから、JSON を取り出す。前後に説明や ``` が付くことがある。
fn json_in(text: &str) -> Option<String> {
    let whole = serde_json::from_str::<Value>(text.trim()).ok().filter(Value::is_object);
    let part = || {
        let from = text.find('{')?;
        serde_json::Deserializer::from_str(&text[from..]).into_iter::<Value>().next()?.ok().filter(Value::is_object)
    };
    whole.or_else(part).map(|v| v.to_string())
}
fn brief(text: &str) -> String {
    text.trim().chars().take(300).collect()
}

// ───── コマンド ─────

/// コマンドの場所。Codex は、アプリの中にも入っている。
#[cfg(desktop)]
fn program(name: &str) -> Option<PathBuf> {
    let inside = || Some(PathBuf::from("/Applications/Codex.app/Contents/Resources/codex")).filter(|p| name == "codex" && p.is_file());
    find(name).or_else(inside)
}

#[cfg(desktop)]
fn ask_command(running: &Running, name: &str, model: &str, job: &Job) -> Result<String, String> {
    let program = program(name).ok_or_else(|| match name {
        "claude" => say("claude コマンドが見つかりません。Claude Code をインストールしてください", "The claude command wasn’t found. Please install Claude Code"),
        "codex" => say("codex コマンドが見つかりません。Codex をインストールしてください", "The codex command wasn’t found. Please install Codex"),
        _ => say("agy コマンドが見つかりません。Antigravity の CLI をインストールしてください", "The agy command wasn’t found. Please install the Antigravity CLI"),
    })?;
    // 本のフォルダでは動かさない。本人の設定ファイルや原稿を、勝手に読ませないため。
    let place = std::env::temp_dir().join(format!("fude-ai-{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
    std::fs::create_dir_all(&place).map_err(|e| e.to_string())?;
    let result = (|| {
        let mut command = Command::new(program);
        command.current_dir(&place).env_remove("CLAUDECODE").env_remove("CLAUDE_CODE_ENTRYPOINT");
        // 役割の説明を別に渡せないものには、頼みごとの前に付ける。
        let both = format!("{}\n\nDon’t use any tools. Reply only with JSON that matches the given schema.\n\n---\n\n{}", job.system, job.prompt);
        let mut input = both.as_str();
        let said = place.join("answer.json");
        match name {
            "claude" => {
                command.args(["-p", "--safe-mode", "--strict-mcp-config", "--tools", "", "--no-session-persistence"]);
                command.args(["--output-format", "json", "--json-schema", job.schema, "--system-prompt", job.system]);
                input = job.prompt;
            }
            "codex" => {
                std::fs::write(place.join("schema.json"), job.schema).map_err(|e| e.to_string())?;
                command.args(["exec", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "-c", "mcp_servers={}", "--output-schema", "schema.json", "--output-last-message", "answer.json"]);
            }
            _ => {
                command.args(["--output-format", "json", "--json-schema", job.schema, "--sandbox", "--disable-slash-commands", "-p", &both]);
                input = "";
            }
        }
        if !model.is_empty() {
            command.args(["--model", model]);
        }
        if name == "codex" {
            command.arg("-");
        }
        let out = run(command, input, Some(running))?;
        let text = out.text();
        let got = match name {
            "codex" => json_in(&std::fs::read_to_string(&said).unwrap_or_default()).ok_or_else(|| reason(&out.stderr)),
            _ => envelope(&text).map_err(|why| if why.is_empty() { reason(&out.stderr) } else { why }),
        };
        got.map_err(|why| format!("{}: {}", say("AI からの応答がありませんでした", "No response from the AI"), if why.is_empty() { say("原因不明", "Unknown reason").into() } else { brief(&why) }))
    })();
    let _ = std::fs::remove_dir_all(&place);
    result
}

/// 標準エラーから、いちばん伝わる1行を選ぶ。
#[cfg(desktop)]
fn reason(stderr: &str) -> String {
    let lines: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let own = lines.iter().rev().find(|l| l.to_lowercase().starts_with("error"));
    own.or(lines.last()).map(|l| l.trim_start_matches("ERROR:").trim().to_string()).unwrap_or_default()
}

/// Claude Code と Antigravity が返す、答えを包んだ JSON。
#[cfg(desktop)]
fn envelope(stdout: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(stdout.trim()).map_err(|_| stdout.trim().to_string())?;
    let last = value.as_array().and_then(|a| a.last()).unwrap_or(&value);
    if last["structured_output"].is_object() {
        return Ok(last["structured_output"].to_string());
    }
    let text = last["result"].as_str().or(last["response"].as_str()).unwrap_or_default();
    if last["is_error"].as_bool() == Some(true) || last["status"].as_str().is_some_and(|s| s != "SUCCESS") {
        return Err(last["error"].as_str().or(last["error"]["message"].as_str()).unwrap_or(text).to_string());
    }
    json_in(text).ok_or_else(|| text.to_string())
}

// ───── API ─────

fn base(api: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("FUDE_AI_URL") {
        return url;
    }
    match api {
        "anthropic" => "https://api.anthropic.com",
        "openai" => "https://api.openai.com",
        _ => "https://generativelanguage.googleapis.com",
    }
    .into()
}
fn headers(api: &str, key: &str) -> Vec<(&'static str, String)> {
    let mut out = vec![("content-type", "application/json".to_string())];
    match api {
        "anthropic" => out.extend([("x-api-key", key.to_string()), ("anthropic-version", "2026-10-21".into())]),
        "openai" => out.push(("authorization", format!("Bearer {key}"))),
        _ => out.extend([("x-goog-api-key", key.to_string()), ("api-revision", "2026-05-20".into())]),
    }
    out
}

/// 断られたときに、別のモデルで答え直してもらう仕組みがあるモデル。本の題材（医療、安全など）で、誤って止められることがあるため。
fn falls_back(model: &str) -> bool {
    ["claude-opus-5", "claude-fable-5-1", "claude-fable-5-2", "claude-sonnet-5-5", "claude-sonnet-5-6"].iter().any(|m| model.starts_with(m))
}

fn compose(api: &str, model: &str, key: &str, job: &Job, fallback: bool) -> Result<Request, String> {
    let schema: Value = serde_json::from_str(job.schema).map_err(|e| e.to_string())?;
    let mut headers = headers(api, key);
    let (path, body) = match api {
        "anthropic" => {
            let mut body = json!({
                "model": model,
                "max_tokens": 32000,
                "system": job.system,
                "messages": [{ "role": "user", "content": job.prompt }],
                "output_config": { "format": { "type": "json_schema", "schema": schema } },
            });
            if fallback {
                body["fallbacks"] = json!("default");
                headers.push(("anthropic-beta", "server-side-fallback-2026-07-01".into()));
            }
            ("/v1/messages", body)
        }
        "openai" => (
            "/v1/responses",
            json!({
                "model": model,
                "store": false,
                "input": [{ "role": "system", "content": job.system }, { "role": "user", "content": job.prompt }],
                "text": { "format": { "type": "json_schema", "name": "answer", "strict": true, "schema": schema } },
            }),
        ),
        _ => (
            "/v1beta/interactions",
            json!({
                "model": model,
                "store": false,
                "system_instruction": job.system,
                "input": job.prompt,
                "response_format": { "type": "text", "mime_type": "application/json", "schema": schema },
            }),
        ),
    };
    Ok(Request { url: format!("{}{path}", base(api)), headers, body: Some(body.to_string()) })
}

/// 失敗の理由を、本人が次にすることの分かる言葉にする。もとの説明も添える。
fn trouble(reply: &Reply, model: &str) -> String {
    let value: Value = serde_json::from_str(&reply.body).unwrap_or_default();
    let first = value.as_array().and_then(|a| a.first()).unwrap_or(&value);
    let said = first["error"]["message"].as_str().or(first["errors"][0]["message"].as_str()).map(String::from).unwrap_or_else(|| reply.body.clone());
    let what = match reply.status {
        401 | 403 => say("API キーが正しくないか、権限がありません", "The API key is wrong or lacks permission").into(),
        404 => format!("{}: {model}", say("モデルが見つかりません", "The model wasn’t found")),
        429 => say("利用枠の上限に達しました。しばらく待ってからお試しください", "You’ve reached the usage limit. Please try again later").into(),
        500.. => say("サービスが混み合っているか、停止しています", "The service is busy or down").into(),
        n => format!("{} ({n})", say("AI に依頼できませんでした", "The request to the AI failed")),
    };
    format!("{what}\n{}", brief(&said))
}

fn cut() -> String {
    say("答えが長すぎて、途中で切れました。範囲を狭めてお試しください", "The answer was cut off because it was too long. Try a smaller range").into()
}
fn refused() -> String {
    say("AI がこの内容への回答を断りました", "The AI declined to answer about this content").into()
}

/// 答えの文章を取り出す。
fn spoken(api: &str, body: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(body).map_err(|_| brief(body))?;
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let texts = |items: Vec<Value>, kind: &str| items.iter().filter(|c| c["type"] == kind).filter_map(|c| c["text"].as_str().map(String::from)).collect::<Vec<_>>();
    let text = match api {
        "anthropic" => {
            match v["stop_reason"].as_str() {
                Some("max_tokens") => return Err(cut()),
                Some("refusal") => return Err(refused()),
                Some("schema_enforcement_failed") => return Err(say("答えの形が崩れていました。もう一度お試しください", "The answer came back malformed. Please try again").into()),
                _ => {}
            }
            texts(list(&v["content"]), "text").pop()
        }
        "openai" => {
            let content: Vec<Value> = list(&v["output"]).iter().filter(|o| o["type"] == "message").flat_map(|o| list(&o["content"])).collect();
            if content.iter().any(|c| c["type"] == "refusal") {
                return Err(refused());
            }
            if v["status"] == "incomplete" {
                return Err(cut());
            }
            Some(texts(content, "output_text").concat())
        }
        _ => {
            if v["status"] == "incomplete" {
                return Err(cut());
            }
            Some(list(&v["steps"]).iter().filter(|s| s["type"] == "model_output").flat_map(|s| texts(list(&s["content"]), "text")).collect())
        }
    };
    text.as_deref().and_then(json_in).ok_or_else(|| {
        let why = v["error"]["message"].as_str().or(v["errors"][0]["message"].as_str()).unwrap_or_default();
        format!("{}: {}", say("AI からの応答がありませんでした", "No response from the AI"), brief(why))
    })
}

fn ask_api(running: &Running, api: &str, model: &str, job: &Job) -> Result<String, String> {
    let key = key(api).ok_or(say("API キーが登録されていません。設定で登録してください", "No API key is saved. Add one in Settings"))?;
    let stopped = running.watch();
    let fallback = api == "anthropic" && falls_back(model);
    let mut reply = send(&compose(api, model, &key, job, fallback)?, &stopped)?;
    if fallback && reply.status == 400 && reply.body.contains("fallback") {
        reply = send(&compose(api, model, &key, job, false)?, &stopped)?;
    }
    if !(200..300).contains(&reply.status) {
        return Err(trouble(&reply, model));
    }
    spoken(api, &reply.body)
}

/// 使えるモデルの名前。新しいものが先に来る並びは、サービスのまま。
pub fn models(api: &str) -> Result<Vec<String>, String> {
    if !APIS.contains(&api) {
        return Err(api.into());
    }
    let key = key(api).ok_or(say("API キーが登録されていません。設定で登録してください", "No API key is saved. Add one in Settings"))?;
    let path = match api {
        "anthropic" => "/v1/models?limit=100",
        "openai" => "/v1/models",
        _ => "/v1beta/models?pageSize=200",
    };
    let reply = send(&Request { url: format!("{}{path}", base(api)), headers: headers(api, &key), body: None }, || false)?;
    if !(200..300).contains(&reply.status) {
        return Err(trouble(&reply, ""));
    }
    let v: Value = serde_json::from_str(&reply.body).map_err(|e| e.to_string())?;
    Ok(names(api, &v))
}
/// 文章を書けるものだけを残す。
fn names(api: &str, v: &Value) -> Vec<String> {
    let items = v["data"].as_array().or(v["models"].as_array()).cloned().unwrap_or_default();
    let mut found: Vec<(i64, String)> = items.iter().filter_map(|m| Some((m["created"].as_i64().unwrap_or(0), m["id"].as_str().or(m["name"].as_str())?.trim_start_matches("models/").to_string()))).collect();
    found.sort_by_key(|(at, _)| -at);
    let other = ["embed", "tts", "image", "audio", "realtime", "transcribe", "whisper", "dall", "moderation", "veo", "imagen", "live", "search", "codex", "computer", "robotics", "sora", "instruct"];
    let ours = |n: &str| match api {
        "openai" => n.starts_with("gpt-") || n.starts_with('o') && n[1..].starts_with(|c: char| c.is_ascii_digit()),
        "google" => n.starts_with("gemini-"),
        _ => true,
    };
    found.into_iter().map(|(_, n)| n).filter(|n| ours(n) && !other.iter().any(|x| n.contains(x))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::Mutex;

    const JOB: Job = Job { system: "役割", prompt: "頼みごと", schema: r#"{"type":"object","properties":{"a":{"type":"integer"}},"required":["a"],"additionalProperties":false}"# };
    /// 環境変数を使うので、1つずつ動かす。
    static TURN: Mutex<()> = Mutex::new(());

    /// 決まった答えを順に返す、手元のサーバー。受け取った頼みごとを返す。
    fn serve(replies: Vec<(u16, String)>) -> std::thread::JoinHandle<Vec<(String, String)>> {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        std::env::set_var("FUDE_AI_URL", format!("http://{}", server.local_addr().unwrap()));
        std::env::set_var("FUDE_AI_KEY", "test-key");
        std::thread::spawn(move || {
            let mut got = vec![];
            for (status, body) in replies {
                let (mut stream, _) = server.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut head, mut length) = (String::new(), 0);
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                        length = n.trim().parse().unwrap();
                    }
                    if line.trim().is_empty() {
                        break;
                    }
                    head.push_str(&line);
                }
                let mut sent = vec![0; length];
                reader.read_exact(&mut sent).unwrap();
                got.push((head.to_lowercase(), String::from_utf8(sent).unwrap()));
                write!(stream, "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            got
        })
    }

    #[test]
    fn asks_each_service_in_its_own_form() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let cases = [
            ("anthropic", "claude-opus-5-6", "/v1/messages", "x-api-key: test-key", "/output_config/format/schema/type", r#"{"stop_reason":"end_turn","content":[{"type":"thinking","thinking":""},{"type":"text","text":"{\"a\":1}"}]}"#),
            ("openai", "gpt-6.3-astra", "/v1/responses", "authorization: bearer test-key", "/text/format/schema/type", r#"{"status":"completed","output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"{\"a\":1}"}]}]}"#),
            ("google", "gemini-flash-latest", "/v1beta/interactions", "x-goog-api-key: test-key", "/response_format/schema/type", r#"{"status":"completed","steps":[{"type":"thought"},{"type":"model_output","content":[{"type":"text","text":"{\"a\":1}"}]}]}"#),
        ];
        for (api, model, path, auth, at, body) in cases {
            let server = serve(vec![(200, body.into())]);
            assert_eq!(ask(&Running::default(), api, model, &JOB).unwrap(), r#"{"a":1}"#, "{api}");
            let [(head, sent)] = &server.join().unwrap()[..] else { panic!() };
            assert!(head.starts_with(&format!("post {path} ")) && head.contains(auth), "{head}");
            let sent: Value = serde_json::from_str(sent).unwrap();
            assert_eq!((sent["model"].as_str(), sent.pointer(at).and_then(Value::as_str)), (Some(model), Some("object")));
            assert!(sent.to_string().contains("頼みごと") && sent.to_string().contains("役割"));
        }
    }

    #[test]
    fn retries_without_an_option_the_service_rejects() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let server = serve(vec![(400, r#"{"type":"error","error":{"type":"invalid_request_error","message":"fallbacks: not available"}}"#.into()), (200, r#"{"stop_reason":"end_turn","content":[{"type":"text","text":"{\"a\":2}"}]}"#.into())]);
        assert_eq!(ask(&Running::default(), "anthropic", "claude-opus-5-6", &JOB).unwrap(), r#"{"a":2}"#);
        let got = server.join().unwrap();
        assert!(got[0].1.contains("fallbacks") && !got[1].1.contains("fallbacks") && !got[1].0.contains("anthropic-beta"));
    }

    #[test]
    fn says_what_to_do_when_it_fails() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        for (status, body, want) in [
            (401, r#"{"error":{"message":"invalid x-api-key"}}"#, "API キーが正しくない"),
            (404, r#"{"error":{"message":"no such model"}}"#, "モデルが見つかりません: m"),
            (429, r#"[{"error":{"message":"quota"}}]"#, "quota"),
            (529, "overloaded", "混み合っている"),
            (200, r#"{"status":"incomplete","output":[]}"#, "途中で切れました"),
            (200, r#"{"status":"completed","output":[{"type":"message","content":[{"type":"refusal","refusal":"no"}]}]}"#, "断りました"),
            (200, r#"{"status":"completed","output":[]}"#, "応答がありませんでした"),
        ] {
            let server = serve(vec![(status, body.into())]);
            let why = ask(&Running::default(), "openai", "m", &JOB).unwrap_err();
            assert!(why.contains(want), "{status} {why}");
            server.join().unwrap();
        }
        for (reason, want) in [("max_tokens", "途中で切れました"), ("refusal", "断りました"), ("schema_enforcement_failed", "形が崩れて")] {
            assert!(spoken("anthropic", &format!(r#"{{"stop_reason":"{reason}","content":[{{"type":"text","text":"{{}}"}}]}}"#)).unwrap_err().contains(want));
        }
        assert!(ask(&Running::default(), "", "", &JOB).unwrap_err().contains("設定"));
    }

    #[test]
    fn stops_waiting_when_canceled() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        std::env::set_var("FUDE_AI_URL", format!("http://{}", server.local_addr().unwrap()));
        std::env::set_var("FUDE_AI_KEY", "test-key");
        let running = Running::default();
        let other = running.clone();
        let stop = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            other.cancel();
        });
        let from = std::time::Instant::now();
        assert!(ask(&running, "openai", "m", &JOB).unwrap_err().contains("キャンセル"));
        assert!(from.elapsed().as_secs() < 5);
        stop.join().unwrap();
        // 前に取り消したことは、次の頼みごとには響かない。
        let server = serve(vec![(200, r#"{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"{\"a\":3}"}]}]}"#.into())]);
        assert!(ask(&running, "openai", "m", &JOB).is_ok());
        server.join().unwrap();
    }

    #[test]
    fn lists_models_that_can_write() {
        let openai = json!({ "data": [{ "id": "gpt-6-luna", "created": 1 }, { "id": "gpt-6.3-astra", "created": 9 }, { "id": "gpt-image-3", "created": 8 }, { "id": "text-embedding-4", "created": 7 }] });
        assert_eq!(names("openai", &openai), ["gpt-6.3-astra", "gpt-6-luna"]);
        let google = json!({ "models": [{ "name": "models/gemini-helium" }, { "name": "models/gemini-4-tts" }, { "name": "models/veo-5" }] });
        assert_eq!(names("google", &google), ["gemini-helium"]);
        assert_eq!(names("anthropic", &json!({ "data": [{ "id": "claude-opus-5-6" }] })), ["claude-opus-5-6"]);
    }

    /// 本物のコマンドに頼む。`FUDE_JOB` に { system, prompt, schema } のファイル、`FUDE_VIA` に名前を入れて、`--ignored` で動かす。
    #[cfg(desktop)]
    #[test]
    #[ignore]
    fn asks_a_real_command() {
        let job: Value = serde_json::from_str(&std::fs::read_to_string(std::env::var("FUDE_JOB").unwrap()).unwrap()).unwrap();
        let schema = job["schema"].to_string();
        let from = std::time::Instant::now();
        let got = ask(&Running::default(), &std::env::var("FUDE_VIA").unwrap(), "", &Job { system: job["system"].as_str().unwrap(), prompt: job["prompt"].as_str().unwrap(), schema: &schema });
        println!("{:?}\n{}", from.elapsed(), got.unwrap_or_else(|e| format!("失敗: {e}")));
    }

    #[cfg(desktop)]
    #[test]
    fn reads_the_answers_of_commands() {
        assert_eq!(envelope(r#"{"is_error":false,"structured_output":{"findings":[]}}"#).unwrap(), r#"{"findings":[]}"#);
        assert_eq!(envelope(r#"[{"type":"system"},{"result":"{\"a\":1}"}]"#).unwrap(), r#"{"a":1}"#);
        assert_eq!(envelope(r#"{"is_error":true,"result":"使用量の上限です"}"#).unwrap_err(), "使用量の上限です");
        assert_eq!(envelope("not json").unwrap_err(), "not json");
        // Antigravity
        assert_eq!(envelope(r#"{"status":"SUCCESS","response":"{\"a\":1}\n{\"a\":1}\n","structured_output":{"a":1}}"#).unwrap(), r#"{"a":1}"#);
        assert_eq!(envelope(r#"{"status":"SUCCESS","response":"はい。\n```json\n{\"a\":1}\n```"}"#).unwrap(), r#"{"a":1}"#);
        assert_eq!(envelope(r#"{"status":"ERROR","response":"","error":"not signed in"}"#).unwrap_err(), "not signed in");
        assert_eq!(reason("2026 ERROR codex_core::auth: Failed\nERROR: Your access token could not be refreshed. Please log out and sign in again.\nWarning: no last agent message"), "Your access token could not be refreshed. Please log out and sign in again.");
    }
}
