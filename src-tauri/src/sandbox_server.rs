//! Static loopback HTTP server serving the sandbox proxy (`sandbox/sandbox.html`, `sandbox/sandbox.js`)
//! embedded at compile time. Bound strictly to `127.0.0.1:0`, `GET` only, no applet HTML or secrets ever
//! cross HTTP. Started at launch by `lib.rs` (`start_sandbox`), which adds its origin to the page's `frame-src` and hands
//! it to the page through the `sandbox_origin` command (capabilities/app.json).

use std::io::{self, ErrorKind};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Semaphore};
use tokio::task::JoinHandle;

const SANDBOX_HTML: &[u8] = include_bytes!("../../sandbox/sandbox.html");
const SANDBOX_JS: &[u8] = include_bytes!("../../sandbox/sandbox.js");
/// Where the self-test's navigation probes go (src/applet/selftest/probe.ts `NAV_PROBE_URL`): the page must refuse it, and
/// it allows frames the port this server is on.
pub(crate) const NAV_PROBE_PORT: u16 = 59999;
const MAX_CALLERS: usize = 32;
const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_DRAIN_BYTES: usize = 64 * 1024;
const DRAIN_IDLE_TIMEOUT: Duration = Duration::from_millis(500);
const CONN_TIMEOUT: Duration = Duration::from_secs(10);

/// A running loopback server for the sandbox proxy. Dropping it stops the listener task.
pub struct SandboxServer {
    addr: SocketAddr,
    origin: String,
    shutdown: Option<oneshot::Sender<()>>,
    task: Option<JoinHandle<()>>,
}

impl SandboxServer {
    /// Start serving `sandbox/sandbox.html` and `sandbox/sandbox.js` on `127.0.0.1:0`,
    /// allowing only `shell_origin` to frame the sandbox via `frame-ancestors`.
    pub async fn start(shell_origin: impl Into<String>) -> io::Result<Self> {
        let shell_origin = shell_origin.into();
        if !valid_origin(&shell_origin) {
            return Err(io::Error::new(ErrorKind::InvalidInput, "invalid shell origin for sandbox CSP"));
        }
        let mut listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        if listener.local_addr()?.port() == NAV_PROBE_PORT {
            // still held while the next is picked, so it is another
            listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        }
        let addr = listener.local_addr()?;
        let port = addr.port();
        let origin = format!("http://127.0.0.1:{port}");
        let (tx, mut rx) = oneshot::channel::<()>();
        let room = Arc::new(Semaphore::new(MAX_CALLERS));
        let html_csp = Arc::new(sandbox_html_csp(&shell_origin));
        let other_csp = Arc::new(other_csp(&shell_origin));

        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut rx => break,
                    accepted = listener.accept() => {
                        let Ok((sock, _)) = accepted else {
                            tokio::time::sleep(Duration::from_millis(200)).await;
                            continue;
                        };
                        let Ok(permit) = room.clone().try_acquire_owned() else { continue };
                        let (html_csp, other_csp) = (html_csp.clone(), other_csp.clone());
                        tokio::spawn(async move {
                            let _permit = permit;
                            let _ = tokio::time::timeout(CONN_TIMEOUT, handle_conn(sock, port, &html_csp, &other_csp)).await;
                        });
                    }
                }
            }
        });

        Ok(Self { addr, origin, shutdown: Some(tx), task: Some(task) })
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn port(&self) -> u16 {
        self.addr.port()
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn stop(mut self) {
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
    }
}

impl Drop for SandboxServer {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
    }
}

fn valid_origin(origin: &str) -> bool {
    if origin == "tauri://localhost" {
        return true;
    }
    let Ok(parsed) = url::Url::parse(origin) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.path() != "/"
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed.port() == Some(0)
    {
        return false;
    }
    let host_ok = match parsed.host() {
        Some(url::Host::Domain(domain)) => {
            !domain.is_empty()
                && domain.split('.').all(|label| {
                    !label.is_empty()
                        && !label.starts_with('-')
                        && !label.ends_with('-')
                        && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                })
        }
        Some(url::Host::Ipv4(_)) | Some(url::Host::Ipv6(_)) => true,
        None => false,
    };
    host_ok && origin == parsed.origin().ascii_serialization()
}

fn sandbox_html_csp(shell_origin: &str) -> String {
    format!(
        "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'; frame-ancestors {shell_origin}"
    )
}

fn other_csp(shell_origin: &str) -> String {
    format!("default-src 'none'; connect-src 'none'; frame-ancestors {shell_origin}")
}

struct Response<'a> {
    status: &'static str,
    content_type: &'static str,
    csp: &'a str,
    allow_get: bool,
    body: &'a [u8],
}

async fn drain_head(sock: &mut TcpStream, tail: &[u8], remaining: &mut usize) {
    let mut window = tail.to_vec();
    let mut scratch = [0u8; 2048];
    while *remaining > 0 {
        let to_read = (*remaining).min(scratch.len());
        match tokio::time::timeout(DRAIN_IDLE_TIMEOUT, sock.read(&mut scratch[..to_read])).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => return,
            Ok(Ok(n)) => {
                *remaining -= n;
                window.extend_from_slice(&scratch[..n]);
                if window.windows(4).any(|w| w == b"\r\n\r\n") {
                    return;
                }
                if window.len() > 3 {
                    window.drain(..window.len() - 3);
                }
            }
        }
    }
}

async fn send_bad_request(sock: &mut TcpStream, other_csp: &str, head_seen: bool, tail: &[u8], already_read: usize) {
    if !head_seen {
        let mut remaining = MAX_DRAIN_BYTES.saturating_sub(already_read);
        drain_head(sock, tail, &mut remaining).await;
    }
    let _ = write_response(sock, Response {
        status: "400 Bad Request",
        content_type: "text/plain; charset=utf-8",
        csp: other_csp,
        allow_get: false,
        body: b"bad request",
    }).await;
}

async fn handle_conn(mut sock: TcpStream, port: u16, html_csp: &str, other_csp: &str) {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    let head_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let end = pos + 4;
            if end > MAX_HEAD_BYTES {
                send_bad_request(&mut sock, other_csp, true, &[], buf.len()).await;
                return;
            }
            break end;
        }
        if buf.len() >= MAX_HEAD_BYTES {
            let tail = &buf[buf.len().saturating_sub(3)..];
            send_bad_request(&mut sock, other_csp, false, tail, buf.len()).await;
            return;
        }
        match sock.read(&mut chunk).await {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    };

    let head = String::from_utf8_lossy(&buf[..head_end]);
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split(' ');
    let (Some(method), Some(target), Some(version), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
        send_bad_request(&mut sock, other_csp, true, &[], buf.len()).await;
        return;
    };
    if !version.starts_with("HTTP/1.") {
        send_bad_request(&mut sock, other_csp, true, &[], buf.len()).await;
        return;
    }

    let expected_host = format!("127.0.0.1:{port}");
    let host_ok = lines.any(|l| {
        l.split_once(':').is_some_and(|(k, v)| k.eq_ignore_ascii_case("host") && v.trim() == expected_host)
    });
    if !host_ok {
        let _ = write_response(&mut sock, Response {
            status: "404 Not Found",
            content_type: "text/plain; charset=utf-8",
            csp: other_csp,
            allow_get: false,
            body: b"not found",
        }).await;
        return;
    }

    if method != "GET" {
        let _ = write_response(&mut sock, Response {
            status: "405 Method Not Allowed",
            content_type: "text/plain; charset=utf-8",
            csp: other_csp,
            allow_get: true,
            body: b"method not allowed",
        }).await;
        return;
    }

    let path = target.split('?').next().unwrap_or("");
    let resp = match path {
        "/sandbox.html" => Response {
            status: "200 OK",
            content_type: "text/html; charset=utf-8",
            csp: html_csp,
            allow_get: false,
            body: SANDBOX_HTML,
        },
        "/sandbox.js" => Response {
            status: "200 OK",
            content_type: "text/javascript; charset=utf-8",
            csp: other_csp,
            allow_get: false,
            body: SANDBOX_JS,
        },
        _ => Response {
            status: "404 Not Found",
            content_type: "text/plain; charset=utf-8",
            csp: other_csp,
            allow_get: false,
            body: b"not found",
        },
    };
    let _ = write_response(&mut sock, resp).await;
}

async fn write_response(sock: &mut TcpStream, resp: Response<'_>) -> io::Result<()> {
    let allow = if resp.allow_get { "allow: GET\r\n" } else { "" };
    let head = format!(
        "HTTP/1.1 {}\r\ncontent-type: {}\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\nx-content-type-options: nosniff\r\ncontent-security-policy: {}\r\n{}connection: close\r\ncontent-length: {}\r\n\r\n",
        resp.status,
        resp.content_type,
        resp.csp,
        allow,
        resp.body.len(),
    );
    sock.write_all(head.as_bytes()).await?;
    sock.write_all(resp.body).await?;
    sock.shutdown().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    enum RawOutcome {
        Response((String, HashMap<String, String>, Vec<u8>)),
        Reset,
    }

    fn is_reset_kind(kind: ErrorKind) -> bool {
        matches!(kind, ErrorKind::ConnectionReset | ErrorKind::BrokenPipe | ErrorKind::ConnectionAborted)
    }

    fn parse_response(out: Vec<u8>) -> (String, HashMap<String, String>, Vec<u8>) {
        let split = out.windows(4).position(|w| w == b"\r\n\r\n").expect("HTTP header terminator");
        let head = String::from_utf8_lossy(&out[..split]).to_string();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap_or("").to_string();
        let mut headers = HashMap::new();
        for line in lines {
            if let Some((k, v)) = line.split_once(':') {
                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        (status, headers, out[split + 4..].to_vec())
    }

    async fn read_outcome(sock: &mut TcpStream, write_err: Option<io::Error>) -> RawOutcome {
        let mut out = Vec::new();
        match sock.read_to_end(&mut out).await {
            Ok(_) if !out.is_empty() => RawOutcome::Response(parse_response(out)),
            Ok(_) => match write_err {
                Some(_) => RawOutcome::Reset,
                None => panic!("server closed connection without sending a response"),
            },
            Err(e) if is_reset_kind(e.kind()) => {
                if out.windows(4).any(|w| w == b"\r\n\r\n") {
                    RawOutcome::Response(parse_response(out))
                } else {
                    RawOutcome::Reset
                }
            }
            Err(e) => panic!("unexpected read error: {e}"),
        }
    }

    async fn try_send_raw(port: u16, req: &str) -> RawOutcome {
        let mut sock = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        let write_err = match sock.write_all(req.as_bytes()).await {
            Ok(()) => None,
            Err(e) if is_reset_kind(e.kind()) => Some(e),
            Err(e) => panic!("unexpected write error: {e}"),
        };
        read_outcome(&mut sock, write_err).await
    }

    async fn send_raw(port: u16, req: &str) -> (String, HashMap<String, String>, Vec<u8>) {
        let mut sock = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        sock.write_all(req.as_bytes()).await.unwrap();
        sock.flush().await.unwrap();
        let mut out = Vec::new();
        sock.read_to_end(&mut out).await.unwrap();
        parse_response(out)
    }

    fn assert_security_headers(headers: &HashMap<String, String>, shell_origin: &str) {
        assert_eq!(headers.get("cache-control").map(String::as_str), Some("no-store"));
        assert_eq!(headers.get("referrer-policy").map(String::as_str), Some("no-referrer"));
        assert_eq!(headers.get("x-content-type-options").map(String::as_str), Some("nosniff"));
        let csp = headers.get("content-security-policy").expect("CSP header");
        assert!(csp.contains("connect-src 'none'"), "csp={csp}");
        assert!(csp.contains(&format!("frame-ancestors {shell_origin}")), "csp={csp}");
    }

    fn assert_bad_request_or_reset(outcome: RawOutcome, shell_origin: &str) {
        match outcome {
            RawOutcome::Response((status, headers, body)) => {
                assert_eq!(status, "HTTP/1.1 400 Bad Request");
                assert_security_headers(&headers, shell_origin);
                assert_eq!(body, b"bad request");
            }
            RawOutcome::Reset => {}
        }
    }

    async fn send_split(port: u16, part1: &str, part2: &str) -> (String, HashMap<String, String>, Vec<u8>) {
        let mut sock = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        sock.write_all(part1.as_bytes()).await.unwrap();
        sock.flush().await.unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        sock.write_all(part2.as_bytes()).await.unwrap();
        sock.flush().await.unwrap();
        let mut out = Vec::new();
        sock.read_to_end(&mut out).await.unwrap();
        parse_response(out)
    }

    #[tokio::test]
    async fn binds_only_to_loopback_and_rejects_bad_shell_origins() {
        for bad in [
            "",
            "null",
            "ftp://localhost",
            "https://*",
            "https://*.example.com",
            "http://*",
            "http://*.localhost",
            "https://a.*.example.com",
            "https://foo*.example.com",
            "https://a.example/",
            "https://a.example/path",
            "https://a.example?",
            "https://a.example?q=1",
            "https://a.example#",
            "https://a.example#frag",
            "https://a.example; script-src *",
            "https://a.example, https://b.example",
            "https://a.example\r\nx: 1",
            "http://user@a.example",
            "http://user:pass@a.example",
            "http://a.example\\b",
            "http://a:b:c",
            "http://a.example:99999",
            "http://a.example:0",
            "http://a.example:abc",
            "http://a.example:",
            "http://a.example:80",
            "https://a.example:443",
            "HTTPS://a.example",
            "https://A.EXAMPLE",
            "http://a..example",
            "http://-a.example",
            "http://a-.example",
            "http://a.example.",
            "http://a_b.example",
            " https://a.example",
            "https://a.example ",
            "tauri://evil",
            "tauri://localhost/",
            "tauri://localhost:1234",
            "tauri://localhost?x",
        ] {
            assert!(SandboxServer::start(bad).await.is_err(), "expected error for {bad:?}");
        }
        for good in [
            "tauri://localhost",
            "https://tauri.localhost",
            "http://localhost:1420",
            "http://127.0.0.1:1420",
            "https://app.example.com",
            "https://app.example.com:8443",
            "https://a.example:80",
            "http://[::1]:1420",
        ] {
            let srv = SandboxServer::start(good).await.unwrap_or_else(|e| panic!("expected ok for {good:?}: {e}"));
            assert_eq!(srv.local_addr().ip(), std::net::IpAddr::V4(Ipv4Addr::LOCALHOST));
            assert!(srv.port() > 0);
            assert_eq!(srv.origin(), format!("http://127.0.0.1:{}", srv.port()));
            srv.stop().await;
        }
    }

    #[tokio::test]
    async fn serves_embedded_sandbox_html_and_js_with_headers() {
        let shell = "https://tauri.localhost";
        let srv = SandboxServer::start(shell).await.unwrap();
        let port = srv.port();

        let (status, headers, body) = send_raw(port, &format!("GET /sandbox.html?shell=https%3A%2F%2Ftauri.localhost HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")).await;
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert_eq!(headers.get("content-type").map(String::as_str), Some("text/html; charset=utf-8"));
        assert_security_headers(&headers, shell);
        let csp = headers.get("content-security-policy").unwrap();
        assert!(csp.contains("frame-src about:"), "csp={csp}");
        assert!(csp.contains("script-src 'self' 'unsafe-inline'"), "csp={csp}");
        assert_eq!(body, SANDBOX_HTML);

        let (status, headers, body) = send_raw(port, &format!("GET /sandbox.js HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")).await;
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert_eq!(headers.get("content-type").map(String::as_str), Some("text/javascript; charset=utf-8"));
        assert_security_headers(&headers, shell);
        assert_eq!(body, SANDBOX_JS);

        srv.stop().await;
    }

    #[tokio::test]
    async fn returns_404_for_other_paths_traversal_and_wrong_host() {
        let shell = "http://localhost:1420";
        let srv = SandboxServer::start(shell).await.unwrap();
        let port = srv.port();

        for path in ["/", "/index.html", "/../Cargo.toml", "/%2e%2e/Cargo.toml", "/sandbox.html/extra", "/sandbox%2ehtml", "/favicon.ico"] {
            let (status, headers, _) = send_raw(port, &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")).await;
            assert_eq!(status, "HTTP/1.1 404 Not Found", "path={path}");
            assert_security_headers(&headers, shell);
        }

        for host in [format!("evil.example:{port}"), format!("localhost:{port}")] {
            let (status, headers, _) = send_raw(port, &format!("GET /sandbox.html HTTP/1.1\r\nHost: {host}\r\n\r\n")).await;
            assert_eq!(status, "HTTP/1.1 404 Not Found", "host={host}");
            assert_security_headers(&headers, shell);
        }

        srv.stop().await;
    }

    #[tokio::test]
    async fn returns_405_for_non_get_methods() {
        let shell = "http://localhost:1420";
        let srv = SandboxServer::start(shell).await.unwrap();
        let port = srv.port();

        for method in ["POST", "PUT", "DELETE", "HEAD", "OPTIONS", "PATCH"] {
            for path in ["/sandbox.html", "/sandbox.js", "/other"] {
                let (status, headers, _) = send_raw(port, &format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")).await;
                assert_eq!(status, "HTTP/1.1 405 Method Not Allowed", "{method} {path}");
                assert_eq!(headers.get("allow").map(String::as_str), Some("GET"));
                assert_security_headers(&headers, shell);
            }
        }

        srv.stop().await;
    }

    #[tokio::test]
    async fn returns_400_for_malformed_or_oversized_requests() {
        let shell = "http://localhost:1420";
        let srv = SandboxServer::start(shell).await.unwrap();
        let port = srv.port();

        let (status, headers, _) = send_raw(port, "BADREQUEST\r\n\r\n").await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        let just_over = format!("GET /sandbox.html HTTP/1.1\r\nX-Pad: {}\r\n\r\n", "a".repeat(MAX_HEAD_BYTES + 16));
        assert!(just_over.len() <= MAX_DRAIN_BYTES);
        let (status, headers, _) = send_raw(port, &just_over).await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        // Split-chunk attack: MAX_HEAD_BYTES - 1 bytes first, then padding + terminator exceeding the limit.
        let prefix = format!("GET /sandbox.html HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Pad: ");
        let part1 = format!("{prefix}{}", "a".repeat(MAX_HEAD_BYTES - 1 - prefix.len()));
        let part2 = format!("{}\r\n\r\n", "b".repeat(16));
        let (status, headers, _) = send_split(port, &part1, &part2).await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        // Boundary: exact MAX_HEAD_BYTES ending in terminator is allowed; MAX_HEAD_BYTES + 1 gets a complete 400.
        let exact_part1 = format!("{prefix}{}", "a".repeat(MAX_HEAD_BYTES - 4 - prefix.len()));
        let (status, headers, body) = send_split(port, &exact_part1, "\r\n\r\n").await;
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert_security_headers(&headers, shell);
        assert_eq!(body, SANDBOX_HTML);

        let (status, headers, _) = send_split(port, &exact_part1, "a\r\n\r\n").await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        // Split request that fills MAX_HEAD_BYTES before the terminator forces drain_head across reads.
        let drain_part1 = format!("{prefix}{}", "a".repeat(MAX_HEAD_BYTES - prefix.len()));
        let drain_part2 = format!("{}\r\n\r\n", "b".repeat(4096));
        assert!(drain_part1.len() + drain_part2.len() <= MAX_DRAIN_BYTES);
        let (status, headers, _) = send_split(port, &drain_part1, &drain_part2).await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        // Request at exact drain budget still receives a complete 400 with security headers.
        let at_budget = format!("{prefix}{}\r\n\r\n", "a".repeat(MAX_DRAIN_BYTES - prefix.len() - 4));
        assert_eq!(at_budget.len(), MAX_DRAIN_BYTES);
        let (status, headers, _) = send_raw(port, &at_budget).await;
        assert_eq!(status, "HTTP/1.1 400 Bad Request");
        assert_security_headers(&headers, shell);

        // Only requests larger than the drain budget may result in a connection reset.
        let over_budget = format!("{prefix}{}\r\n\r\n", "a".repeat(MAX_DRAIN_BYTES - prefix.len() + 4096));
        assert!(over_budget.len() > MAX_DRAIN_BYTES);
        assert_bad_request_or_reset(try_send_raw(port, &over_budget).await, shell);

        srv.stop().await;
    }
}
