use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

use super::{anthropic::Stream, guard::guarded, *};

#[test]
fn reads_a_streamed_answer_split_anywhere() {
    let sse = "event: content_block_delta\r\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Halo é\"}}\r\n\r\n\
               data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n";
    let mut stream = Stream::default();
    for byte in sse.as_bytes() {
        stream.push(&[*byte]).unwrap();
    }
    assert_eq!(stream.finish().unwrap(), "Halo é");
    let mut refused = Stream::default();
    refused.push(b"data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"}}\n").unwrap();
    assert!(refused.finish().unwrap_err().message.contains("declined"));
    assert!(Stream::default().finish().is_err());
}

#[test]
fn keeps_keys_away_from_unsafe_addresses() {
    let config = |url: &str, key: &str| ProviderConfig { provider: ProviderName::Openai, base_url: url.into(), api_key: key.into() };
    for url in ["http://169.254.169.254/v1", "https://[fe80::1]/v1", "http://8.8.8.8/v1", "http://[::ffff:169.254.1.1]/v1"] {
        assert!(guarded(&config(url, "k"), "/models").is_err(), "{url}");
    }
    for url in ["http://127.0.0.1:11434/v1", "http://192.168.1.2/v1", "https://api.openai.com/v1"] {
        assert!(guarded(&config(url, "k"), "/models").is_ok(), "{url}");
    }
}

/// Answers one request with the given JSON.
async fn server(body: &'static str) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut request = [0; 4096];
        let _ = socket.read(&mut request).await;
        let reply = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        socket.write_all(reply.as_bytes()).await.unwrap();
    });
    url
}

#[test]
fn talks_to_an_openai_compatible_server() {
    tauri::async_runtime::block_on(async {
        let config = |base_url| ProviderConfig { provider: ProviderName::Openai, base_url, api_key: String::new() };
        let list = server(r#"{"data":[{"id":"models/b"},{"id":"a"},{"id":"text-embedding-3"}]}"#).await;
        let ids: Vec<String> = list_models(&config(list)).await.unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["a", "b"]);
        let chat = server(r#"{"choices":[{"message":{"content":"hi"},"finish_reason":"stop"}]}"#).await;
        assert_eq!(complete(&config(chat), "a", "s", "u").await.unwrap(), "hi");
    });
}
