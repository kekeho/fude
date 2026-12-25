//! HTTPS の通信。macOS と iOS では、端末の仕組み（NSURLSession）を使う。証明書やプロキシの設定は、端末のものに従う。

use crate::lang::say;
#[cfg(target_vendor = "apple")]
use block2::RcBlock;
#[cfg(target_vendor = "apple")]
use objc2::AnyThread;
#[cfg(target_vendor = "apple")]
use objc2_foundation::{NSData, NSError, NSHTTPURLResponse, NSMutableURLRequest, NSString, NSURL, NSURLResponse, NSURLSession, NSURLSessionConfiguration};
use std::sync::mpsc;
use std::time::Duration;

pub struct Request {
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    /// なければ GET、あれば POST。
    pub body: Option<String>,
}
#[derive(Debug)]
pub struct Reply {
    pub status: isize,
    pub body: String,
}

/// 長い文章の翻訳は、返り始めるまでに数分かかることがある。
const PATIENCE: f64 = 900.0;

/// 送って、答えを待つ。`stopped` が true になったら、待つのをやめる。
#[cfg(not(target_vendor = "apple"))]
pub fn send(request: &Request, stopped: impl Fn() -> bool) -> Result<Reply, String> {
    let (url, headers, body) = (request.url.clone(), request.headers.clone(), request.body.clone());
    let (tell, answer) = mpsc::channel();
    std::thread::spawn(move || {
        let ask = || -> Result<Reply, ureq::Error> {
            let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs_f64(PATIENCE))).build().into();
            let mut reply = match body {
                Some(body) => headers.iter().fold(agent.post(&url), |r, (k, v)| r.header(*k, v)).send(body)?,
                None => headers.iter().fold(agent.get(&url), |r, (k, v)| r.header(*k, v)).call()?,
            };
            Ok(Reply { status: reply.status().as_u16() as isize, body: reply.body_mut().read_to_string()? })
        };
        let _ = tell.send(ask().map_err(|e| e.to_string()));
    });
    loop {
        match answer.recv_timeout(Duration::from_millis(150)) {
            Ok(x) => return x.map_err(|why| format!("{}: {why}", say("通信できませんでした", "Couldn’t connect"))),
            Err(mpsc::RecvTimeoutError::Timeout) if !stopped() => {}
            Err(_) => return Err(say("キャンセルしました", "Canceled").into()),
        }
    }
}

/// 送って、答えを待つ。`stopped` が true になったら、やめる。
#[cfg(target_vendor = "apple")]
pub fn send(request: &Request, stopped: impl Fn() -> bool) -> Result<Reply, String> {
    let url = NSURL::URLWithString(&NSString::from_str(&request.url)).ok_or_else(|| format!("URL: {}", request.url))?;
    let ask = NSMutableURLRequest::initWithURL(NSMutableURLRequest::alloc(), &url);
    ask.setTimeoutInterval(PATIENCE);
    if let Some(body) = &request.body {
        ask.setHTTPMethod(&NSString::from_str("POST"));
        ask.setHTTPBody(Some(&NSData::with_bytes(body.as_bytes())));
    }
    for (name, value) in &request.headers {
        ask.setValue_forHTTPHeaderField(Some(&NSString::from_str(value)), &NSString::from_str(name));
    }
    let (tell, answer) = mpsc::channel::<Result<Reply, String>>();
    let done = RcBlock::new(move |data: *mut NSData, response: *mut NSURLResponse, error: *mut NSError| {
        // SAFETY: 渡されるのは、この呼び出しのあいだ生きている、正しい種類のオブジェクトか null。
        let (data, response, error) = unsafe { (data.as_ref(), response.as_ref(), error.as_ref()) };
        let _ = tell.send(match error {
            Some(e) => Err(e.localizedDescription().to_string()),
            None => Ok(Reply {
                status: response.and_then(|r| r.downcast_ref::<NSHTTPURLResponse>()).map_or(0, |r| r.statusCode()),
                body: data.map(|d| String::from_utf8_lossy(&d.to_vec()).into_owned()).unwrap_or_default(),
            }),
        });
    });
    // 送った文章や答えを、端末に残さない。
    let settings = NSURLSessionConfiguration::ephemeralSessionConfiguration();
    settings.setTimeoutIntervalForRequest(PATIENCE);
    let session = NSURLSession::sessionWithConfiguration(&settings);
    let task = unsafe { session.dataTaskWithRequest_completionHandler(&ask, &done) };
    task.resume();
    let result = loop {
        match answer.recv_timeout(Duration::from_millis(150)) {
            Ok(x) => break x.map_err(|why| format!("{}: {why}", say("通信できませんでした", "Couldn’t connect"))),
            Err(mpsc::RecvTimeoutError::Timeout) if stopped() => {
                task.cancel();
                break Err(say("キャンセルしました", "Canceled").into());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(_) => break Err(say("通信できませんでした", "Couldn’t connect").into()),
        }
    };
    session.finishTasksAndInvalidate();
    result
}
