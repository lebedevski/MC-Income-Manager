/**
 * 本地加密存储（记住密码用）
 *
 * 密码绝不明文落盘。加密交给平台原生能力：
 *   - Windows (Tauri)：DPAPI（CryptProtectData，绑定当前 Windows 用户）
 *   - Android：AndroidKeyStore 里的 AES/GCM 密钥
 *   - iOS：Keychain 里的对称密钥 + AES/GCM
 *   - 浏览器开发模式：WebCrypto AES-GCM，密钥存在 localStorage（仅防「肉眼可见」，非强安全）
 *
 * 存储格式：localStorage['mccash.secure.<email>'] = "v1:<base64 密文>"
 */
const KEY_PREFIX = 'mccash.secure.';
const FORMAT_VERSION = 'v1';

async function platformEncrypt(plain: string): Promise<string> {
  const { platformSecureEncrypt } = await import('./platform');
  return platformSecureEncrypt(plain);
}

async function platformDecrypt(cipher: string): Promise<string> {
  const { platformSecureDecrypt } = await import('./platform');
  return platformSecureDecrypt(cipher);
}

function storageKey(email: string): string {
  return `${KEY_PREFIX}${email.trim().toLowerCase()}`;
}

export async function savePassword(email: string, password: string): Promise<void> {
  const trimmed = email.trim();
  if (!trimmed || !password) return;
  try {
    const cipher = await platformEncrypt(password);
    localStorage.setItem(storageKey(trimmed), `${FORMAT_VERSION}:${cipher}`);
  } catch {
    // 加密不可用时宁可不保存，也不降级成明文
  }
}

export async function loadPassword(email: string): Promise<string | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  try {
    const raw = localStorage.getItem(storageKey(trimmed));
    if (!raw) return null;
    const [version, ...rest] = raw.split(':');
    if (version !== FORMAT_VERSION) return null;
    const cipher = rest.join(':');
    if (!cipher) return null;
    return await platformDecrypt(cipher);
  } catch {
    return null;
  }
}

export function clearPassword(email: string): void {
  try {
    if (email.trim()) localStorage.removeItem(storageKey(email.trim()));
  } catch {
    // ignore
  }
}

/** 清掉所有记住的密码（退出登录 / 切换账号时用） */
export function clearAllPasswords(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(KEY_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    // ignore
  }
}
