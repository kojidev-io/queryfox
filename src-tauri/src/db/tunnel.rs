//! An SSH tunnel: a local port whose connections are forwarded to the database through an SSH server.

use std::sync::{Arc, Mutex};

use russh::{
    client::{self, AuthResult, KeyboardInteractiveAuthResponse},
    keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key},
};
use tokio::{net::TcpListener, task::JoinSet};

use super::errors::failure;
use crate::{error::AppError, store::SshParams};

/// Closes the SSH session and every forwarded connection when dropped.
pub struct Tunnel {
    pub local_port: u16,
    /// The server's host key, to be remembered; set only when none was remembered yet.
    pub new_fingerprint: Option<String>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.task.abort();
    }
}

struct Handler {
    expected: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = key else { return Ok(false) };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        // Trust on first use: without a remembered key, this one is accepted and then pinned.
        let trusted = self.expected.as_ref().is_none_or(|expected| *expected == fingerprint);
        *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = Some(fingerprint);
        Ok(trusted)
    }
}

fn ssh_error(e: russh::Error) -> AppError {
    log::warn!("ssh: {e:?}");
    failure("ssh_failed")
}

pub async fn open(ssh: &SshParams, host: &str, port: u16) -> Result<Tunnel, AppError> {
    let seen = Arc::new(Mutex::new(None));
    let handler = Handler { expected: ssh.fingerprint.clone(), seen: seen.clone() };
    let config = client::Config { keepalive_interval: Some(std::time::Duration::from_secs(15)), ..Default::default() };
    let connected = client::connect(Arc::new(config), (ssh.host.as_str(), ssh.port), handler).await;
    let seen = seen.lock().unwrap_or_else(|e| e.into_inner()).take();
    let mut handle = connected.map_err(|e| {
        if ssh.fingerprint.is_some() && seen.is_some() && seen != ssh.fingerprint {
            return failure("ssh_host_key_changed");
        }
        ssh_error(e)
    })?;
    authenticate(&mut handle, ssh).await?;

    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|_| failure("ssh_failed"))?;
    let local_port = listener.local_addr().map_err(|_| failure("ssh_failed"))?.port();
    let host = host.to_owned();
    let handle = Arc::new(handle);
    let task = tokio::spawn(async move {
        let mut forwarded = JoinSet::new();
        while let Ok((mut socket, peer)) = listener.accept().await {
            while forwarded.try_join_next().is_some() {}
            let handle = handle.clone();
            let host = host.clone();
            forwarded.spawn(async move {
                let channel = handle.channel_open_direct_tcpip(host, port.into(), "127.0.0.1", peer.port().into()).await;
                match channel {
                    Ok(channel) => {
                        // Ends when either side closes; dropping both then closes the other.
                        let _ = tokio::io::copy_bidirectional(&mut socket, &mut channel.into_stream()).await;
                    }
                    Err(e) => log::warn!("ssh forward: {e:?}"),
                }
            });
        }
    });
    let new_fingerprint = if ssh.fingerprint.is_none() { seen } else { None };
    Ok(Tunnel { local_port, new_fingerprint, task })
}

async fn authenticate(handle: &mut client::Handle<Handler>, ssh: &SshParams) -> Result<(), AppError> {
    let user = ssh.username.as_str();
    let done = if let Some(key) = &ssh.secret.private_key {
        let key = decode_secret_key(key, ssh.secret.passphrase.as_deref()).map_err(|_| failure("ssh_auth_failed"))?;
        let hash = handle.best_supported_rsa_hash().await.map_err(ssh_error)?.flatten();
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        handle.authenticate_publickey(user, key).await.map_err(ssh_error)?.success()
    } else {
        let password = ssh.secret.password.clone().unwrap_or_default();
        match handle.authenticate_password(user, password.clone()).await.map_err(ssh_error)? {
            AuthResult::Success => true,
            // Some servers only offer password login as "keyboard-interactive".
            AuthResult::Failure { .. } => keyboard_interactive(handle, user, &password).await?,
        }
    };
    if done { Ok(()) } else { Err(failure("ssh_auth_failed")) }
}

async fn keyboard_interactive(handle: &mut client::Handle<Handler>, user: &str, password: &str) -> Result<bool, AppError> {
    let mut response = handle.authenticate_keyboard_interactive_start(user, None::<String>).await.map_err(ssh_error)?;
    // A server may ask several times; give up rather than loop forever.
    for _ in 0..4 {
        match response {
            KeyboardInteractiveAuthResponse::Success => return Ok(true),
            KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                let answers = vec![password.to_owned(); prompts.len()];
                response = handle.authenticate_keyboard_interactive_respond(answers).await.map_err(ssh_error)?;
            }
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use russh::{
        Channel,
        keys::ssh_key::{LineEnding, PrivateKey, private::Ed25519Keypair},
        server::{self, Auth, ChannelOpenHandle, Msg, Session, VerifiedPublicKey},
    };
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpStream,
    };

    use super::*;
    use crate::store::SshSecret;

    fn key(seed: u8) -> PrivateKey {
        PrivateKey::from(Ed25519Keypair::from_seed(&[seed; 32]))
    }

    /// Accepts the password "pw" or the key of seed 2, and forwards where it is asked to.
    struct Server;

    impl server::Handler for Server {
        type Error = russh::Error;

        async fn auth_password(&mut self, _user: &str, password: &str) -> Result<Auth, Self::Error> {
            Ok(if password == "pw" { Auth::Accept } else { Auth::reject() })
        }

        async fn auth_publickey(&mut self, _user: &str, offered: VerifiedPublicKey<'_>) -> Result<Auth, Self::Error> {
            Ok(if offered.public_key.key_data() == key(2).public_key().key_data() { Auth::Accept } else { Auth::reject() })
        }

        async fn channel_open_direct_tcpip(
            &mut self,
            channel: Channel<Msg>,
            host: &str,
            port: u32,
            _originator: &str,
            _originator_port: u32,
            reply: ChannelOpenHandle,
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            let target = (host.to_owned(), port as u16);
            reply.accept().await;
            tokio::spawn(async move {
                if let Ok(mut socket) = TcpStream::connect(target).await {
                    let _ = tokio::io::copy_bidirectional(&mut socket, &mut channel.into_stream()).await;
                }
            });
            Ok(())
        }
    }

    async fn ssh_server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let config = Arc::new(server::Config {
            keys: vec![key(1)],
            auth_rejection_time: std::time::Duration::from_millis(10),
            ..Default::default()
        });
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let config = config.clone();
                tokio::spawn(async move {
                    if let Ok(session) = server::run_stream(config, socket, Server).await {
                        let _ = session.await;
                    }
                });
            }
        });
        port
    }

    /// Answers one connection with what it received.
    async fn echo_server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0; 4];
            socket.read_exact(&mut buffer).await.unwrap();
            socket.write_all(&buffer).await.unwrap();
        });
        port
    }

    fn params(port: u16, secret: SshSecret, fingerprint: Option<String>) -> SshParams {
        SshParams { host: "127.0.0.1".into(), port, username: "me".into(), secret, fingerprint }
    }

    fn password(value: &str) -> SshSecret {
        SshSecret { password: Some(value.into()), ..Default::default() }
    }

    #[test]
    fn forwards_and_pins_the_host_key() {
        tauri::async_runtime::block_on(async {
            let (port, echo) = (ssh_server().await, echo_server().await);
            let tunnel = open(&params(port, password("pw"), None), "127.0.0.1", echo).await.unwrap();
            let mut socket = TcpStream::connect(("127.0.0.1", tunnel.local_port)).await.unwrap();
            socket.write_all(b"ping").await.unwrap();
            let mut buffer = [0; 4];
            socket.read_exact(&mut buffer).await.unwrap();
            assert_eq!(&buffer, b"ping");

            let pinned = tunnel.new_fingerprint.clone().unwrap();
            assert!(pinned.starts_with("SHA256:"));
            let again = open(&params(port, password("pw"), Some(pinned)), "127.0.0.1", echo).await.unwrap();
            assert!(again.new_fingerprint.is_none());
            let other = params(port, password("pw"), Some("SHA256:something-else".into()));
            assert_eq!(open(&other, "127.0.0.1", echo).await.err().unwrap().code, "ssh_host_key_changed");
        });
    }

    #[test]
    fn signs_in_with_a_key_and_rejects_wrong_secrets() {
        tauri::async_runtime::block_on(async {
            let port = ssh_server().await;
            let pem = |seed| key(seed).to_openssh(LineEnding::LF).unwrap().to_string();
            let good = SshSecret { private_key: Some(pem(2)), ..Default::default() };
            open(&params(port, good, None), "127.0.0.1", 1).await.unwrap();
            let bad = SshSecret { private_key: Some(pem(3)), ..Default::default() };
            let junk = SshSecret { private_key: Some("not a key".into()), ..Default::default() };
            for secret in [bad, junk, password("nope")] {
                assert_eq!(open(&params(port, secret, None), "127.0.0.1", 1).await.err().unwrap().code, "ssh_auth_failed");
            }
        });
    }
}
