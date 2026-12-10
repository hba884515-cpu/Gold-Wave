const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let zca = null;
let zcaLoadError = null;
let zcaLoadPromise = null;
let zcaAutoInstallAttempted = false;

function tryRequireZcaSync() {
  if (zca) return zca;
  const candidates = [
    'zca-js',
    path.join(__dirname, 'node_modules', 'zca-js', 'dist', 'cjs', 'index.cjs')
  ];
  for (const modPath of candidates) {
    try {
      const loaded = require(modPath);
      if (loaded && loaded.Zalo) {
        zca = loaded;
        zcaLoadError = null;
        return zca;
      }
    } catch (err) {
      zcaLoadError = err && err.message ? err.message : String(err);
    }
  }
  return null;
}

tryRequireZcaSync();
if (!zca && zcaLoadError) {
  console.warn('[ZaloBot] Lần nạp đầu zca-js chưa thành công:', zcaLoadError);
}

const SESSION_FILE = path.join(__dirname, 'zalo_bot_db.json');
const DISCLAIMER_IMAGE_PATH = path.join(__dirname, 'assets', 'gold-wave-disclaimer.png');
const MAX_LOGS = 30;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const DEFAULT_DISCLAIMER_TEXT = [
  '━━━━━━━━━━━━━━━━━━',
  '⚠️ LƯU Ý THAM KHẢO (GOLD WAVE V8): Đây chỉ là phân tích & tín hiệu tự động từ ứng dụng Gold Wave V8 đang trong quá trình hoàn thiện. Mọi người vui lòng tham khảo, chủ động chắt lọc thông tin, kết hợp nhận định riêng và quản trị rủi ro cẩn thận trước khi vào lệnh. Xin cảm ơn & mong cả nhà thông cảm!'
].join('\n');

let onPersistHook = null;

function safeReadSession() {
  if (process.env.ZALO_BOT_CONFIG) {
    try {
      const envParsed = JSON.parse(process.env.ZALO_BOT_CONFIG);
      if (envParsed && envParsed.credentials) return envParsed;
    } catch (e) {
      console.warn('[ZaloBot] Lỗi parse ZALO_BOT_CONFIG:', e.message);
    }
  }
  try {
    if (fs.existsSync(SESSION_FILE)) {
      const raw = fs.readFileSync(SESSION_FILE, 'utf8');
      if (raw) return JSON.parse(raw);
    }
  } catch (e) {
    console.warn('[ZaloBot] Lỗi đọc zalo_bot_db.json:', e.message);
  }
  return {};
}

function safeWriteSession(data) {
  try {
    fs.writeFileSync(SESSION_FILE, JSON.stringify(data, null, 2), 'utf8');
    if (typeof onPersistHook === 'function') {
      onPersistHook(SESSION_FILE, data);
    }
  } catch (e) {
    console.warn('[ZaloBot] Không thể ghi zalo_bot_db.json:', e.message);
  }
}

class ZaloBotManager {
  constructor() {
    const saved = safeReadSession();
    this.state = {
      enabled: saved.enabled !== undefined ? Boolean(saved.enabled) : true,
      autoTrend: saved.autoTrend !== undefined ? Boolean(saved.autoTrend) : true,
      autoNews: saved.autoNews !== undefined ? Boolean(saved.autoNews) : true,
      includeDisclaimerText: saved.includeDisclaimerText !== undefined ? Boolean(saved.includeDisclaimerText) : true,
      includeDisclaimerImage: saved.includeDisclaimerImage !== undefined ? Boolean(saved.includeDisclaimerImage) : true,
      lastTrendSlot: saved.lastTrendSlot || '',
      lastNewsDate: saved.lastNewsDate || '',
      lastNewsSlot: saved.lastNewsSlot || '',
      notifiedNewsKeys: Array.isArray(saved.notifiedNewsKeys) ? saved.notifiedNewsKeys : [],
      preNewsWarnKeys: Array.isArray(saved.preNewsWarnKeys) ? saved.preNewsWarnKeys : [],
      credentials: saved.credentials || null,
      accountName: saved.accountName || '',
      accountId: saved.accountId || '',
      targetGroupId: saved.targetGroupId || '',
      targetGroupName: saved.targetGroupName || '',
      groups: Array.isArray(saved.groups) ? saved.groups : [],
      logs: Array.isArray(saved.logs) ? saved.logs : [],
      lastSentAt: saved.lastSentAt || null,
      lastError: null
    };

    this.api = null;
    this.connected = false;
    this._cachedDisclaimerImage = null;
    this.qrSession = {
      status: 'IDLE', // IDLE | STARTING | QR_READY | SCANNED | SUCCESS | EXPIRED | DECLINED | ERROR
      image: null,
      scannedUser: null,
      error: null,
      abortFn: null,
      updatedAt: null
    };

    this.sendQueue = [];
    this.isSending = false;
  }

  getDisclaimerAttachment() {
    if (this._cachedDisclaimerImage) return this._cachedDisclaimerImage;
    try {
      if (!fs.existsSync(DISCLAIMER_IMAGE_PATH)) return null;
      const buf = fs.readFileSync(DISCLAIMER_IMAGE_PATH);
      if (!buf || buf.length < 24) return null;
      const width = buf.readUInt32BE(16) || 1200;
      const height = buf.readUInt32BE(20) || 540;
      this._cachedDisclaimerImage = {
        data: buf,
        filename: 'gold-wave-v8-disclaimer.png',
        metadata: {
          totalSize: buf.length,
          width,
          height
        }
      };
      return this._cachedDisclaimerImage;
    } catch (err) {
      console.warn('[ZaloBot] Không thể đọc ảnh lưu ý:', err.message);
      return null;
    }
  }

  addLog(msg) {
    const vnTime = new Date().toLocaleTimeString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false
    });
    const entry = `[${vnTime}] ${msg}`;
    this.state.logs = [entry, ...(this.state.logs || [])].slice(0, MAX_LOGS);
    this.persist();
  }

  persist() {
    safeWriteSession({
      enabled: this.state.enabled,
      autoTrend: this.state.autoTrend,
      autoNews: this.state.autoNews,
      includeDisclaimerText: this.state.includeDisclaimerText,
      includeDisclaimerImage: this.state.includeDisclaimerImage,
      lastTrendSlot: this.state.lastTrendSlot,
      lastNewsDate: this.state.lastNewsDate,
      lastNewsSlot: this.state.lastNewsSlot,
      notifiedNewsKeys: this.state.notifiedNewsKeys,
      preNewsWarnKeys: this.state.preNewsWarnKeys,
      credentials: this.state.credentials,
      accountName: this.state.accountName,
      accountId: this.state.accountId,
      targetGroupId: this.state.targetGroupId,
      targetGroupName: this.state.targetGroupName,
      groups: this.state.groups,
      logs: this.state.logs,
      lastSentAt: this.state.lastSentAt
    });
  }

  getSessionFilePath() {
    return SESSION_FILE;
  }

  setOnPersistHook(fn) {
    onPersistHook = typeof fn === 'function' ? fn : null;
  }

  getSessionSnapshot() {
    return {
      enabled: this.state.enabled,
      autoTrend: this.state.autoTrend,
      autoNews: this.state.autoNews,
      includeDisclaimerText: this.state.includeDisclaimerText,
      includeDisclaimerImage: this.state.includeDisclaimerImage,
      lastTrendSlot: this.state.lastTrendSlot,
      lastNewsDate: this.state.lastNewsDate,
      lastNewsSlot: this.state.lastNewsSlot,
      notifiedNewsKeys: this.state.notifiedNewsKeys,
      preNewsWarnKeys: this.state.preNewsWarnKeys,
      credentials: this.state.credentials,
      accountName: this.state.accountName,
      accountId: this.state.accountId,
      targetGroupId: this.state.targetGroupId,
      targetGroupName: this.state.targetGroupName,
      groups: this.state.groups,
      logs: this.state.logs,
      lastSentAt: this.state.lastSentAt
    };
  }

  applyHydratedSession(remoteObj) {
    if (!remoteObj || typeof remoteObj !== 'object' || Array.isArray(remoteObj)) return false;
    const keys = [
      'enabled', 'autoTrend', 'autoNews', 'includeDisclaimerText', 'includeDisclaimerImage',
      'lastTrendSlot', 'lastNewsDate', 'lastNewsSlot', 'notifiedNewsKeys', 'preNewsWarnKeys',
      'credentials', 'accountName', 'accountId', 'targetGroupId', 'targetGroupName',
      'groups', 'logs', 'lastSentAt'
    ];
    let changed = false;
    for (const k of keys) {
      if (remoteObj[k] !== undefined) {
        if (k === 'credentials' && !remoteObj.credentials && this.state.credentials) continue;
        this.state[k] = remoteObj[k];
        changed = true;
      }
    }
    if (changed) {
      try {
        fs.writeFileSync(SESSION_FILE, JSON.stringify(this.getSessionSnapshot(), null, 2), 'utf8');
      } catch (_) {}
    }
    return changed;
  }

  async ensureZcaLoaded() {
    if (tryRequireZcaSync()) return zca;
    if (zcaLoadPromise) return zcaLoadPromise;

    zcaLoadPromise = (async () => {
      try {
        const esmMod = await import('zca-js');
        const resolved = esmMod && esmMod.Zalo ? esmMod : (esmMod && esmMod.default && esmMod.default.Zalo ? esmMod.default : null);
        if (resolved) {
          zca = resolved;
          zcaLoadError = null;
          return zca;
        }
      } catch (err) {
        zcaLoadError = err && err.message ? err.message : String(err);
      }

      if (!zcaAutoInstallAttempted) {
        zcaAutoInstallAttempted = true;
        try {
          console.log('[ZaloBot] Tự động cài đặt zca-js@^2.4.0 trên server...');
          await new Promise((resolve, reject) => {
            execFile('npm', ['install', 'zca-js@^2.4.0', '--no-save', '--no-audit', '--no-fund'], {
              cwd: __dirname,
              timeout: 60000
            }, (err, _stdout, stderr) => {
              if (err) return reject(new Error(stderr || err.message));
              resolve();
            });
          });
          if (tryRequireZcaSync()) return zca;
          const postInstallEsm = await import('zca-js');
          const resolved = postInstallEsm && postInstallEsm.Zalo ? postInstallEsm : (postInstallEsm && postInstallEsm.default && postInstallEsm.default.Zalo ? postInstallEsm.default : null);
          if (resolved) {
            zca = resolved;
            zcaLoadError = null;
            return zca;
          }
        } catch (installErr) {
          zcaLoadError = installErr && installErr.message ? installErr.message : String(installErr);
          console.warn('[ZaloBot] Auto-install zca-js thất bại:', zcaLoadError);
        }
      }
      return null;
    })();

    try {
      return await zcaLoadPromise;
    } finally {
      zcaLoadPromise = null;
    }
  }

  async init() {
    await this.ensureZcaLoaded();
    if (!zca || !this.state.credentials) return false;
    try {
      const zalo = new zca.Zalo({ selfListen: false, checkUpdate: false, logging: false });
      this.api = await zalo.login(this.state.credentials);
      this.connected = true;
      this.state.lastError = null;
      await this.syncAccountInfo();
      await this.refreshGroups();
      this.addLog(`Tự động kết nối lại Zalo (${this.state.accountName || 'Nick phụ'}) thành công.`);
      return true;
    } catch (err) {
      this.connected = false;
      this.api = null;
      this.state.lastError = err.message || 'Lỗi khôi phục phiên Zalo';
      this.addLog(`Phiên Zalo cũ hết hạn hoặc bị văng: ${this.state.lastError}`);
      return false;
    }
  }

  async syncAccountInfo() {
    if (!this.api) return;
    try {
      const info = await this.api.fetchAccountInfo();
      const profile = info && (info.profile || info);
      if (profile) {
        this.state.accountName = profile.displayName || profile.zaloName || profile.username || this.state.accountName;
        this.state.accountId = profile.userId || profile.uid || this.state.accountId;
      }
    } catch (_) {}
  }

  async startQRLogin() {
    await this.ensureZcaLoaded();
    if (!zca) {
      throw new Error(`Thư viện zca-js chưa sẵn sàng trên server${zcaLoadError ? ` (${zcaLoadError})` : ''}`);
    }
    if (this.qrSession.abortFn) {
      try { this.qrSession.abortFn(); } catch (_) {}
    }

    this.qrSession = {
      status: 'STARTING',
      image: null,
      scannedUser: null,
      error: null,
      abortFn: null,
      updatedAt: Date.now()
    };

    const zalo = new zca.Zalo({ selfListen: false, checkUpdate: false, logging: false });
    const EventType = zca.LoginQRCallbackEventType;
    let capturedCredentials = null;

    // Chạy bất đồng bộ để API HTTP trả về ngay và UI poll lấy QR
    zalo.loginQR({ userAgent: USER_AGENT, language: 'vi' }, event => {
      if (!event) return;
      if (event.actions && typeof event.actions.abort === 'function') {
        this.qrSession.abortFn = event.actions.abort;
      }
      if (event.type === EventType.QRCodeGenerated && event.data && event.data.image) {
        const rawImg = String(event.data.image);
        this.qrSession.image = rawImg.startsWith('data:') ? rawImg : `data:image/png;base64,${rawImg}`;
        this.qrSession.status = 'QR_READY';
        this.qrSession.updatedAt = Date.now();
      } else if (event.type === EventType.QRCodeScanned && event.data) {
        this.qrSession.status = 'SCANNED';
        this.qrSession.scannedUser = event.data.display_name || 'Đang xác nhận trên điện thoại...';
        this.qrSession.updatedAt = Date.now();
      } else if (event.type === EventType.QRCodeExpired) {
        this.qrSession.status = 'EXPIRED';
        this.qrSession.image = null;
        this.qrSession.updatedAt = Date.now();
      } else if (event.type === EventType.QRCodeDeclined) {
        this.qrSession.status = 'DECLINED';
        this.qrSession.image = null;
        this.qrSession.updatedAt = Date.now();
      } else if (event.type === EventType.GotLoginInfo && event.data) {
        capturedCredentials = {
          cookie: event.data.cookie,
          imei: event.data.imei,
          userAgent: event.data.userAgent || USER_AGENT,
          language: 'vi'
        };
      }
    }).then(async api => {
      this.api = api;
      this.connected = true;
      this.state.lastError = null;
      if (capturedCredentials) {
        this.state.credentials = capturedCredentials;
      }
      this.qrSession.status = 'SUCCESS';
      this.qrSession.image = null;
      this.qrSession.abortFn = null;
      this.qrSession.updatedAt = Date.now();

      await this.syncAccountInfo();
      await this.refreshGroups();
      if (!this.state.targetGroupId && Array.isArray(this.state.groups)) {
        const preferred = this.state.groups.find(g => String(g.name || '').toUpperCase().includes('PRIORITIZE'));
        if (preferred) {
          this.state.targetGroupId = preferred.id;
          this.state.targetGroupName = preferred.name;
        }
      }
      this.persist();
      this.addLog(`Đăng nhập QR thành công (${this.state.accountName || 'Nick phụ'}).`);
    }).catch(err => {
      this.qrSession.status = 'ERROR';
      this.qrSession.error = err && err.message ? err.message : 'Lỗi tạo/quét QR';
      this.qrSession.abortFn = null;
      this.qrSession.updatedAt = Date.now();
    });

    // Chờ tối đa 3 giây cho QR đầu tiên kịp sinh ra
    for (let i = 0; i < 15; i++) {
      if (this.qrSession.status !== 'STARTING') break;
      await new Promise(r => setTimeout(r, 200));
    }
    return this.getPublicStatus();
  }

  async refreshGroups() {
    if (!this.api || !this.connected) return [];
    const resp = await this.api.getAllGroups();
    const ids = Object.keys((resp && resp.gridVerMap) || {});
    const groups = [];

    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      try {
        const infoRes = await this.api.getGroupInfo(batch);
        const map = (infoRes && infoRes.gridInfoMap) || {};
        for (const gid of batch) {
          const g = map[gid];
          if (g) {
            groups.push({
              id: gid,
              name: g.name || `Nhóm ${gid}`,
              totalMember: g.totalMember || 0
            });
          }
        }
      } catch (_) {}
    }

    groups.sort((a, b) => {
      const aName = String(a.name || '').toUpperCase();
      const bName = String(b.name || '').toUpperCase();
      const ap = (aName.includes('CĐ.HỖ TRỢ') || aName.includes('PRIORITIZE')) ? 0 : 1;
      const bp = (bName.includes('CĐ.HỖ TRỢ') || bName.includes('PRIORITIZE')) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    this.state.groups = groups;
    this.persist();
    return groups;
  }

  selectGroup(groupId, groupName) {
    const found = (this.state.groups || []).find(g => g.id === groupId);
    this.state.targetGroupId = String(groupId || '').trim();
    this.state.targetGroupName = groupName || (found && found.name) || this.state.targetGroupId;
    this.persist();
    this.addLog(`Đã chọn nhóm nhận tín hiệu 24/7: "${this.state.targetGroupName}"`);
  }

  setEnabled(val) {
    this.state.enabled = Boolean(val);
    this.persist();
    this.addLog(this.state.enabled ? 'Đã BẬT gửi tự động 24/7 lên nhóm Zalo.' : 'Đã TẠM TẮT gửi tự động lên nhóm Zalo.');
  }

  setReportSettings({ autoTrend, autoNews, includeDisclaimerText, includeDisclaimerImage }) {
    if (autoTrend !== undefined) this.state.autoTrend = Boolean(autoTrend);
    if (autoNews !== undefined) this.state.autoNews = Boolean(autoNews);
    if (includeDisclaimerText !== undefined) this.state.includeDisclaimerText = Boolean(includeDisclaimerText);
    if (includeDisclaimerImage !== undefined) this.state.includeDisclaimerImage = Boolean(includeDisclaimerImage);
    this.persist();
    this.addLog(
      `Cập nhật nội dung: Xu hướng=${this.state.autoTrend ? 'BẬT' : 'TẮT'}, Tin tức=${this.state.autoNews ? 'BẬT' : 'TẮT'}, Lưu ý chữ=${this.state.includeDisclaimerText ? 'BẬT' : 'TẮT'}, Ảnh lưu ý=${this.state.includeDisclaimerImage ? 'BẬT' : 'TẮT'}`
    );
  }

  logout() {
    if (this.qrSession.abortFn) {
      try { this.qrSession.abortFn(); } catch (_) {}
    }
    this.api = null;
    this.connected = false;
    this.state.credentials = null;
    this.state.accountName = '';
    this.state.accountId = '';
    this.state.groups = [];
    this.qrSession = { status: 'IDLE', image: null, scannedUser: null, error: null, abortFn: null, updatedAt: null };
    this.persist();
    this.addLog('Đã đăng xuất phiên nick Zalo phụ trên server.');
  }

  exportConfigBase64() {
    if (!this.state.credentials) return null;
    return JSON.stringify({
      enabled: this.state.enabled,
      autoTrend: this.state.autoTrend,
      autoNews: this.state.autoNews,
      includeDisclaimerText: this.state.includeDisclaimerText,
      includeDisclaimerImage: this.state.includeDisclaimerImage,
      credentials: this.state.credentials,
      accountName: this.state.accountName,
      accountId: this.state.accountId,
      targetGroupId: this.state.targetGroupId,
      targetGroupName: this.state.targetGroupName
    });
  }

  getPublicStatus() {
    const effectiveLastError = this.state.lastError || (!zca && zcaLoadError ? `Chưa nạp được zca-js: ${zcaLoadError}` : null);
    return {
      zcaReady: Boolean(zca),
      connected: this.connected,
      enabled: this.state.enabled,
      autoTrend: this.state.autoTrend,
      autoNews: this.state.autoNews,
      includeDisclaimerText: this.state.includeDisclaimerText !== false,
      includeDisclaimerImage: this.state.includeDisclaimerImage !== false,
      disclaimerImageReady: Boolean(this.getDisclaimerAttachment()),
      accountName: this.state.accountName,
      targetGroupId: this.state.targetGroupId,
      targetGroupName: this.state.targetGroupName,
      groups: this.state.groups || [],
      lastSentAt: this.state.lastSentAt,
      lastError: effectiveLastError,
      logs: this.state.logs || [],
      qr: {
        status: this.qrSession.status,
        image: this.qrSession.image,
        scannedUser: this.qrSession.scannedUser,
        error: this.qrSession.error
      }
    };
  }

  appendDisclaimerText(text) {
    const raw = String(text || '');
    if (!raw || raw.includes('LƯU Ý THAM KHẢO (GOLD WAVE V8)')) return raw;
    return `${raw}\n${DEFAULT_DISCLAIMER_TEXT}`;
  }

  enqueueMessage(text, label = 'TIN NHẮN', options = {}) {
    if (!zca || !this.connected || !this.api) return false;
    if (!this.state.enabled || !this.state.targetGroupId) return false;
    this.sendQueue.push({ text, label, options });
    this.drainQueue();
    return true;
  }

  async sendDirect(text, label = 'TEST', options = {}) {
    if (!zca || !this.connected || !this.api) {
      throw new Error('Nick Zalo phụ chưa đăng nhập trên server');
    }
    if (!this.state.targetGroupId) {
      throw new Error('Chưa chọn nhóm Zalo nhận tín hiệu');
    }
    const attachDisclaimer = Boolean(options && options.attachDisclaimer);
    const forceImage = Boolean(options && options.forceImage);
    const finalText = (attachDisclaimer && this.state.includeDisclaimerText !== false)
      ? this.appendDisclaimerText(text)
      : String(text || '');

    try {
      await this.api.sendMessage(finalText, this.state.targetGroupId, zca.ThreadType.Group);
      this.state.lastSentAt = new Date().toISOString();
      this.state.lastError = null;
      this.addLog(`Đã gửi ${label} -> "${this.state.targetGroupName || this.state.targetGroupId}"`);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      this.state.lastError = msg;
      if (/zpw_sek|cookie|login|unauthorized|expired|session/i.test(msg)) {
        this.connected = false;
        this.addLog(`Phiên Zalo bị ngắt (${msg}). Hãy dùng nick phụ khác và không mở trùng trên trình duyệt web.`);
      } else {
        this.addLog(`Lỗi gửi ${label}: ${msg}`);
      }
      throw err;
    }

    if (attachDisclaimer && this.state.includeDisclaimerImage !== false) {
      const nowMs = Date.now();
      const recentlySentImg = !forceImage && this._lastDisclaimerImageSentAt && (nowMs - this._lastDisclaimerImageSentAt < 90 * 1000);
      if (!recentlySentImg) {
        const attachment = this.getDisclaimerAttachment();
        if (attachment) {
          try {
            await new Promise(r => setTimeout(r, 450));
            await this.api.sendMessage(
              {
                msg: '📌 Lưu ý tham khảo từ Gold Wave V8 (mời cả nhà xem ảnh đính kèm)',
                attachments: [attachment]
              },
              this.state.targetGroupId,
              zca.ThreadType.Group
            );
            this._lastDisclaimerImageSentAt = Date.now();
            this.addLog(`Đã đính kèm ảnh Lưu ý (${label}) -> "${this.state.targetGroupName || this.state.targetGroupId}"`);
          } catch (imgErr) {
            const imgMsg = imgErr && imgErr.message ? imgErr.message : String(imgErr);
            this.addLog(`Cảnh báo: Chưa gửi được ảnh Lưu ý (${label}): ${imgMsg}`);
          }
        }
      }
    }
  }

  async drainQueue() {
    if (this.isSending) return;
    this.isSending = true;
    try {
      while (this.sendQueue.length > 0) {
        const item = this.sendQueue.shift();
        try {
          await this.sendDirect(item.text, item.label, item.options || {});
        } catch (_) {}
        await new Promise(r => setTimeout(r, 700));
      }
    } finally {
      this.isSending = false;
    }
  }

  fmtPrice(assetKey, val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return String(val ?? '-');
    const dec = String(assetKey || '').toLowerCase() === 'btc' ? 0 : 2;
    return '$' + num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  getVnClock() {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    const timeParts = now.toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    }).split(':');
    return {
      dateStr,
      hour: parseInt(timeParts[0], 10) || 0,
      minute: parseInt(timeParts[1], 10) || 0,
      hm: `${timeParts[0]}:${timeParts[1]}`
    };
  }

  getSessionTag(hour, minute) {
    const hm = hour * 60 + minute;
    if (hm >= 6 * 60 && hm < 12 * 60 + 30) return 'PHIÊN SÁNG (Á)';
    if (hm >= 12 * 60 + 30 && hm < 18 * 60 + 30) return 'PHIÊN CHIỀU (ÂU)';
    if (hm >= 18 * 60 + 30) return 'PHIÊN TỐI (MỸ)';
    return 'NGOÀI GIỜ';
  }

  computeSwingLevels(key, s) {
    const price = Number(s.livePrice) || 0;
    const defaultAtr = key === 'btc' ? 250 : (key === 'xag' ? 0.25 : 8);
    const atr = Number(s.atr) > 0 ? Number(s.atr) : defaultAtr;
    const minStep = Math.max(atr * 0.45, key === 'btc' ? 180 : (key === 'xag' ? 0.15 : 4.5));

    const rawCandidates = [
      s.ema20,
      s.ema50,
      s.lastSwingLow,
      s.lastSwingHigh,
      s.swBottom,
      s.swTop,
      s.supertrend && s.supertrend.value
    ].map(Number).filter(v => Number.isFinite(v) && v > 0);

    const pickDistinctBelow = (anchor, step) => {
      const found = rawCandidates.filter(v => v < anchor - step * 0.4).sort((a, b) => b - a)[0];
      return (found && (anchor - found) <= step * 3.5) ? found : (anchor - step);
    };
    const pickDistinctAbove = (anchor, step) => {
      const found = rawCandidates.filter(v => v > anchor + step * 0.4).sort((a, b) => a - b)[0];
      return (found && (found - anchor) <= step * 3.5) ? found : (anchor + step);
    };

    const s1 = pickDistinctBelow(price, Math.max(minStep, atr * 0.9));
    const s2 = pickDistinctBelow(s1, Math.max(minStep, atr * 1.15));
    const s3 = s2 - Math.max(minStep * 1.1, atr * 1.25);

    const r1 = pickDistinctAbove(price, Math.max(minStep, atr * 0.9));
    const r2 = pickDistinctAbove(r1, Math.max(minStep, atr * 1.15));
    const r3 = r2 + Math.max(minStep * 1.1, atr * 1.25);

    const swBottom = Number.isFinite(Number(s.swBottom)) && Number(s.swBottom) > 0
      ? Math.min(Number(s.swBottom), s1)
      : s1;
    const swTop = Number.isFinite(Number(s.swTop)) && Number(s.swTop) > 0
      ? Math.max(Number(s.swTop), r1)
      : r1;

    return { s1, s2, s3, r1, r2, r3, swBottom, swTop, atr };
  }

  buildPriceScenarios(key, s) {
    if (!s || !s.livePrice) return null;
    const lv = this.computeSwingLevels(key, s);
    const f = (v) => this.fmtPrice(key, v);
    const price = Number(s.livePrice) || 0;
    const ema20 = Number(s.ema20) || price;
    const score = Number(s.score) || 0;
    const dir = String(s.direction || 'BUY').toUpperCase();
    const stateUp = String(s.marketState || '').toUpperCase();
    const isBuyBias = dir === 'BUY';
    const isSideway = /SIDEWAY|CHOP|RANGE|SW\b/.test(stateUp);
    const isPullback = !s.shouldEmit && score < 75 && (/PULLBACK/.test(stateUp) || Boolean(s.choch));

    let primaryScenario = '';
    let counterScenario = '';

    if (isSideway) {
      primaryScenario = `Giá quanh ${f(price)} đang đi ngang/nhiễu trong vùng ${f(lv.s1)} – ${f(lv.r1)} (quanh EMA20 ${f(ema20)}). Nếu thủng đóng nến dưới ${f(lv.s1)}, kỳ vọng trượt về ${f(lv.s2)}, sâu hơn có thể lùi tới ${f(lv.s3)}.`;
      counterScenario = `Ngược lại, nếu đóng nến bật vượt dứt khoát vùng cản ${f(lv.r1)}, giá sẽ mở sóng hướng lên tiếp cận ${f(lv.r2)}, xa hơn là ${f(lv.r3)}.`;
    } else if (isBuyBias) {
      const pullNote = isPullback || price < ema20
        ? `Nếu giữ trên hỗ trợ ${f(lv.s1)} và lấy lại EMA20 (${f(ema20)})`
        : `Nếu điều chỉnh nhẹ về quanh ${f(lv.s1)} – ${f(ema20)} nhưng không gãy`;
      primaryScenario = `${pullNote}, kỳ vọng lực tăng đẩy giá lên test ${f(lv.r1)}, vượt đẹp sẽ hướng tiếp tới ${f(lv.r2)}, mở rộng xa hơn lên ${f(lv.r3)}.`;
      counterScenario = `Trường hợp đi ngược kỳ vọng (giá đóng nến thủng ${f(lv.s1)}), đà tăng bị vô hiệu và giá có thể điều chỉnh sâu hơn về ${f(lv.s2)}, sâu nhất tiếp cận ${f(lv.s3)}.`;
    } else {
      const pullNote = isPullback || price > ema20
        ? `Nếu hồi nhẹ lên vùng ${f(ema20)} – ${f(lv.r1)} nhưng bị chặn dưới ${f(lv.r1)}`
        : `Nếu tiếp tục giữ dưới cản ${f(lv.r1)} (dưới EMA20 ${f(ema20)})`;
      primaryScenario = `${pullNote}, kỳ vọng giá điều chỉnh giảm về ${f(lv.s1)}, xuyên thủng mốc này sẽ chỉnh sâu hơn xuống ${f(lv.s2)} (xa hơn: ${f(lv.s3)}).`;
      counterScenario = `Trường hợp đi ngược kỳ vọng (giá bật vượt và đóng nến trên ${f(lv.r1)}), áp lực giảm tạm mất hiệu lực và giá sẽ hồi tiếp cận các vùng ${f(lv.r2)}, mạnh hơn tiến tới ${f(lv.r3)}.`;
    }

    const newsGoldScenarios = [
      `• Nếu tin XẤU cho USD (Vàng TĂNG): Bứt qua ${f(lv.r1)} ➔ hướng tới ${f(lv.r2)}, mạnh hơn chạm ${f(lv.r3)}.`,
      `• Nếu tin TỐT cho USD (Vàng GIẢM): Thủng ${f(lv.s1)} ➔ điều chỉnh về ${f(lv.s2)}, sâu hơn lùi tới ${f(lv.s3)}.`
    ].join('\n');

    return {
      lv,
      isSideway,
      isPullback,
      isBuyBias,
      primaryScenario,
      counterScenario,
      newsGoldScenarios
    };
  }

  formatTrendReport(states, goldOpen = true) {
    const vn = this.getVnClock();
    const sessionTag = this.getSessionTag(vn.hour, vn.minute);
    const lines = [`📊 PHÂN TÍCH XU HƯỚNG & KỊCH BẢN VÙNG GIÁ • ${sessionTag} • ${vn.hm} (${vn.dateStr})`];
    const order = [
      { key: 'xau', label: '🟡 VÀNG (XAU/USD)' },
      { key: 'btc', label: '🟠 BITCOIN (BTC/USD)' },
      { key: 'xag', label: '⚪ BẠC (XAG/USD)' }
    ];

    let hasGoldOrSilver = false;
    for (const item of order) {
      const s = states && states[item.key];
      if (!s || !s.ready) continue;
      const isMetal = item.key === 'xau' || item.key === 'xag';
      if (isMetal) hasGoldOrSilver = true;

      const sc = this.buildPriceScenarios(item.key, s);
      const lv = sc.lv;
      const score = Number(s.score) || 0;
      const dir = String(s.direction || 'BUY').toUpperCase();
      const stateUp = String(s.marketState || '').toUpperCase();
      const { isBuyBias, isSideway, isPullback } = sc;
      const closedTag = (isMetal && !goldOpen) ? ' [Chốt tuần - Đang nghỉ]' : '';

      const ema20Str = this.fmtPrice(item.key, s.ema20);
      const ema50Str = s.ema50 ? this.fmtPrice(item.key, s.ema50) : '-';
      const stStr = s.supertrend
        ? `ST ${s.supertrend.dir === 'BULL' ? 'Xanh ↑' : 'Đỏ ↓'} ${this.fmtPrice(item.key, s.supertrend.value)}`
        : '';
      const mtfStr = s.mtf && s.mtf.summary ? s.mtf.summary : '';

      let trendPlain = '';
      if (isSideway) {
        trendPlain = `⏸️ ĐANG ĐI NGANG / NHIỄU (${stateUp} ${score}/100) — chưa có động lượng sóng rõ, đứng ngoài quan sát biên ${this.fmtPrice(item.key, lv.s1)} – ${this.fmtPrice(item.key, lv.r1)}.`;
      } else if (isPullback) {
        const biasTxt = isBuyBias ? 'Xu hướng chính vẫn nghiêng TĂNG' : 'Xu hướng chính vẫn nghiêng GIẢM';
        const chochTxt = s.choch ? ' và đang có nhịp chỉnh/rung lắc ngắn hạn' : ' nhưng giá đang hồi kỹ thuật về vùng đệm';
        trendPlain = `${biasTxt}${chochTxt} (${score}/100).`;
      } else if (stateUp.includes('UPTREND') || isBuyBias) {
        trendPlain = `Đang TĂNG chủ đạo (${score}/100) — giá giữ trên EMA20 (${ema20Str}) & EMA50 (${ema50Str}), cấu trúc ${s.structure || 'HH/HL'} ủng hộ phe Mua.`;
      } else {
        trendPlain = `Đang GIẢM chủ đạo (${score}/100) — giá nằm dưới EMA20 (${ema20Str}) & EMA50 (${ema50Str}), cấu trúc ${s.structure || 'LH/LL'} ủng hộ phe Bán.`;
      }

      let actionLine = '';
      if (s.shouldEmit) {
        actionLine = `✅ Đạt chuẩn tín hiệu ${dir} (${score}/100) — theo dõi điểm Entry/TP/SL chi tiết ở tin báo lệnh.`;
      } else {
        const block0 = Array.isArray(s.blockReasons) && s.blockReasons[0] ? s.blockReasons[0] : '';
        if (isSideway) {
          actionLine = `⏸️ KHÔNG VÀO LỆNH GIỮA HỘP — chỉ đánh khi nến đóng phá rõ dưới ${this.fmtPrice(item.key, lv.s1)} hoặc vượt trên ${this.fmtPrice(item.key, lv.r1)}.`;
        } else if (score >= 75) {
          actionLine = `🎯 Thiết lập đẹp (${score}/100): Ưu tiên canh ${isBuyBias ? 'MUA' : 'BÁN'} thuận xu hướng quanh EMA20 (${ema20Str}) — ${block0 || 'chờ nến đóng xác nhận'}. Tránh FOMO đuổi xa EMA!`;
        } else {
          actionLine = `👀 Chưa vào lệnh (${score}/100) — ${block0 || 'chờ đồng thuận rõ hơn mới có kèo chuẩn'}.`;
        }
      }

      lines.push(
        `\n${item.label}${closedTag} • Giá: ${this.fmtPrice(item.key, s.livePrice)}`,
        `• Xu hướng: ${trendPlain}`,
        `• Kỹ thuật: EMA20 ${ema20Str} | EMA50 ${ema50Str}${stStr ? ' | ' + stStr : ''}${mtfStr ? ' | ' + mtfStr : ''}`,
        `• Các vùng giá chú ý: Hỗ trợ ${this.fmtPrice(item.key, lv.s1)} ➔ ${this.fmtPrice(item.key, lv.s2)} ➔ ${this.fmtPrice(item.key, lv.s3)} | Kháng cự ${this.fmtPrice(item.key, lv.r1)} ➔ ${this.fmtPrice(item.key, lv.r2)} ➔ ${this.fmtPrice(item.key, lv.r3)}`,
        `• 📍 Kịch bản chính: ${sc.primaryScenario}`,
        `• 🔄 Kịch bản ngược lại: ${sc.counterScenario}`,
        `• Hành động: ${actionLine}`
      );
    }

    if (!goldOpen || !hasGoldOrSilver) {
      lines.push('\n🕒 Lưu ý phiên: Vàng & Bạc đang nghỉ cuối tuần (tự mở lại 05:00 sáng Thứ 2 VN) — số liệu Vàng/Bạc ở trên là mốc chốt tuần tham khảo chuẩn bị phiên Á.');
    }
    return lines.join('\n');
  }

  formatNewsReport(newsData, headerTitle = null, states = null) {
    const vn = this.getVnClock();
    const outlook = (newsData && newsData.dailyOutlook) || {};
    const events = Array.isArray(newsData && newsData.events) ? newsData.events : [];
    const important = events
      .filter(e => /HIGH|MEDIUM/i.test(String(e.importance || e.impact || '')))
      .slice(0, 5);

    const title = headerTitle || `📰 PHÂN TÍCH TIN TỨC & KỊCH BẢN GIÁ • ${vn.dateStr} (${vn.hm})`;
    const lines = [title];
    if (outlook.macroSummary) lines.push(`• Tổng quan: ${outlook.macroSummary}`);
    if (outlook.expectedVolatility) lines.push(`• Biến động dự kiến: ${outlook.expectedVolatility}`);

    if (important.length > 0) {
      lines.push('• Lịch tin đáng chú ý:');
      for (const ev of important) {
        const impTag = String(ev.importance || ev.impact || '').toUpperCase() === 'HIGH' ? '🔴' : '🟠';
        const vals = [];
        if (ev.actual && ev.actual !== '-') vals.push(`TT: ${ev.actual}`);
        if (ev.forecast && ev.forecast !== '-') vals.push(`DB: ${ev.forecast}`);
        if (ev.previous && ev.previous !== '-') vals.push(`Kỳ trước: ${ev.previous}`);
        const valStr = vals.length > 0 ? ` (${vals.join(' | ')})` : '';
        lines.push(`  ${impTag} ${ev.eventTimeVietnam || ev.time || '--:--'} ${ev.title_vn || ev.title}${valStr}`);
      }
    } else {
      lines.push('• Không có tin High Impact lớn sắp công bố, giá chạy chủ yếu theo các vùng kỹ thuật EMA/Supertrend.');
    }

    if (outlook.goldViewpointText) lines.push(`• Góc nhìn Vàng: ${outlook.goldViewpointText}`);
    if (outlook.usdViewpointText) lines.push(`• Góc nhìn USD/DXY: ${outlook.usdViewpointText}`);

    const xauState = states && states.xau && states.xau.ready ? states.xau : null;
    if (xauState) {
      const sc = this.buildPriceScenarios('xau', xauState);
      if (sc) {
        lines.push(`• 🧭 Vùng giá Vàng phản ứng quanh tin (Live ${this.fmtPrice('xau', xauState.livePrice)}):`);
        lines.push(sc.newsGoldScenarios);
      }
    }

    if (outlook.riskWarning) lines.push(`• Lưu ý rủi ro: ${outlook.riskWarning}`);
    return lines.join('\n');
  }

  formatPreNewsAlert(ev, minsLeft, states = null) {
    const tStr = ev.eventTimeVietnam || ev.time || '--:--';
    const cur = ev.currency || ev.country || 'USD';
    const goldImpact = ev.detailedAnalysis && ev.detailedAnalysis.assetImpacts && ev.detailedAnalysis.assetImpacts.gold;
    const beforeAct = ev.detailedAnalysis && ev.detailedAnalysis.actionablePlaybook && ev.detailedAnalysis.actionablePlaybook.beforeRelease;
    const lines = [
      `⚠️ CẢNH BÁO TIN MẠNH SẮP RA (CÒN ~${minsLeft} PHÚT)`,
      `• Sự kiện: 🔴 ${tStr} VN — ${ev.title_vn || ev.title} (${cur})`,
      `• Số liệu: Dự báo ${ev.forecast || '-'} | Kỳ trước ${ev.previous || '-'}`
    ];
    if (goldImpact) lines.push(`• Tác động Vàng: ${goldImpact}`);
    const xauState = states && states.xau && states.xau.ready ? states.xau : null;
    if (xauState) {
      const sc = this.buildPriceScenarios('xau', xauState);
      if (sc) {
        lines.push(`• Mốc giá XAU theo dõi ngay lúc ra tin (Live ${this.fmtPrice('xau', xauState.livePrice)}):`);
        lines.push(sc.newsGoldScenarios);
      }
    }
    lines.push(`• Hành động: ${beforeAct || 'Rà soát các lệnh đang mở, cân nhắc dời SL về hòa vốn/SL Dương & hạn chế vào lệnh mới sát giờ tin ra!'}`);
    return lines.join('\n');
  }

  checkScheduledDigests({ states, newsData, isGoldMarketOpen = true }) {
    if (!zca || !this.connected || !this.api) return;
    if (!this.state.enabled || !this.state.targetGroupId) return;

    const vn = this.getVnClock();
    const hmNum = vn.hour * 60 + vn.minute;
    const nowMs = Date.now();

    // 1. Bản tin Xu hướng thị trường 3 buổi/ngày: Sáng 08:30, Chiều 14:00 (Âu), Tối 19:30 (Mỹ)
    if (this.state.autoTrend && states) {
      let slot = '';
      if (hmNum >= 8 * 60 + 30 && hmNum < 9 * 60) slot = `${vn.dateStr}_SANG`;
      else if (hmNum >= 14 * 60 && hmNum < 14 * 60 + 30) slot = `${vn.dateStr}_CHIEU`;
      else if (hmNum >= 19 * 60 + 30 && hmNum < 20 * 60) slot = `${vn.dateStr}_TOI`;

      if (slot && this.state.lastTrendSlot !== slot) {
        this.state.lastTrendSlot = slot;
        this.persist();
        this.enqueueMessage(this.formatTrendReport(states, isGoldMarketOpen), `XU HƯỚNG ${slot}`, { attachDisclaimer: true });
      }
    }

    // 2. Tin tức: Sáng (08:30), Chiều Âu (14:00 nếu có tin đáng chú ý), Tối Mỹ (19:30), Cảnh báo trước 15p tin HIGH, & Số liệu Actual vừa công bố
    if (this.state.autoNews && newsData) {
      const events = Array.isArray(newsData.events) ? newsData.events : [];
      const todayHighEvents = events.filter(e =>
        String(e.importance || e.impact || '').toUpperCase() === 'HIGH' &&
        String(e.dateStr || e.eventDate || '') === vn.dateStr
      );

      // 2a. Cảnh báo trước 15 phút cho từng tin HIGH Impact chưa ra số liệu
      const preWarnSet = new Set(this.state.preNewsWarnKeys || []);
      let preChanged = false;
      for (const ev of todayHighEvents) {
        if (ev.actual && ev.actual !== '-') continue;
        const evTs = Number(ev.timestamp) || (ev.eventTimeUTC ? Date.parse(ev.eventTimeUTC) : NaN);
        if (!Number.isFinite(evTs)) continue;
        const diffMin = (evTs - nowMs) / 60000;
        const warnKey = `${ev.id || ev.title}_${vn.dateStr}`;
        if (diffMin > 0 && diffMin <= 16 && !preWarnSet.has(warnKey)) {
          preWarnSet.add(warnKey);
          preChanged = true;
          this.enqueueMessage(
            this.formatPreNewsAlert(ev, Math.max(1, Math.round(diffMin)), states),
            `NHẮC TIN 15P ${ev.title_vn || ev.title}`,
            { attachDisclaimer: true }
          );
        }
      }

      // 2b. Số liệu Actual vừa công bố
      const releasedHigh = todayHighEvents.filter(e => e.actual && e.actual !== '-');
      const knownKeys = new Set(this.state.notifiedNewsKeys || []);
      const newlyReleased = releasedHigh.filter(e => !knownKeys.has(`${e.id || e.title}:${e.actual}`));

      // 2c. Các khung điểm tin cố định (Sáng 08:30, Chiều 14:00 nếu có tin vừa/mạnh trong ngày, Tối 19:30 đầu phiên Mỹ)
      const hasNotableToday = events.some(e =>
        /HIGH|MEDIUM/i.test(String(e.importance || e.impact || '')) &&
        String(e.dateStr || e.eventDate || '') === vn.dateStr
      );
      let newsSlot = '';
      let newsHeader = null;
      if (hmNum >= 8 * 60 + 30 && hmNum < 9 * 60) {
        newsSlot = `${vn.dateStr}_SANG`;
        newsHeader = `📰 PHÂN TÍCH TIN TỨC SÁNG • ${vn.dateStr} (${vn.hm})`;
      } else if (hmNum >= 14 * 60 && hmNum < 14 * 60 + 30 && hasNotableToday) {
        newsSlot = `${vn.dateStr}_CHIEU`;
        newsHeader = `📰 ĐIỂM TIN PHIÊN ÂU (CHIỀU) • ${vn.dateStr} (${vn.hm})`;
      } else if (hmNum >= 19 * 60 + 30 && hmNum < 20 * 60) {
        newsSlot = `${vn.dateStr}_TOI`;
        newsHeader = `📰 ĐIỂM TIN PHIÊN MỸ (TỐI) • ${vn.dateStr} (${vn.hm})`;
      }

      const needScheduledNews = Boolean(newsSlot && this.state.lastNewsSlot !== newsSlot && (newsSlot !== `${vn.dateStr}_SANG` || this.state.lastNewsDate !== vn.dateStr));
      if (needScheduledNews || newlyReleased.length > 0 || preChanged) {
        if (newsSlot && needScheduledNews) this.state.lastNewsSlot = newsSlot;
        if (newsSlot === `${vn.dateStr}_SANG`) this.state.lastNewsDate = vn.dateStr;
        newlyReleased.forEach(e => knownKeys.add(`${e.id || e.title}:${e.actual}`));
        this.state.notifiedNewsKeys = Array.from(knownKeys).slice(-60);
        this.state.preNewsWarnKeys = Array.from(preWarnSet).slice(-60);
        this.persist();

        if (newlyReleased.length > 0) {
          this.enqueueMessage(
            this.formatNewsReport(newsData, `📰 CẬP NHẬT SỐ LIỆU TIN MẠNH • ${vn.dateStr} (${vn.hm})`, states),
            'TIN MẠNH RA SỐ',
            { attachDisclaimer: true }
          );
        } else if (needScheduledNews) {
          this.enqueueMessage(
            this.formatNewsReport(newsData, newsHeader, states),
            `TIN TỨC ${newsSlot}`,
            { attachDisclaimer: true }
          );
        }
      }
    }
  }

  async sendTrendNow(states, goldOpen = true) {
    await this.sendDirect(this.formatTrendReport(states, goldOpen), 'XU HƯỚNG NGAY', { attachDisclaimer: true, forceImage: true });
  }

  async sendNewsNow(newsData, states = null) {
    await this.sendDirect(this.formatNewsReport(newsData, null, states), 'TIN TỨC NGAY', { attachDisclaimer: true, forceImage: true });
  }

  notifySignalNew(sig) {
    if (!sig) return;
    const isBuy = String(sig.type || '').toUpperCase() === 'BUY';
    const dirLabel = isBuy ? '🟢 MUA (BUY)' : '🔴 BÁN (SELL)';
    const lines = [
      `⚡ TÍN HIỆU MỚI • ${sig.pair || sig.asset.toUpperCase()} • ${dirLabel}`,
      `• Mã lệnh: ${sig.id || '-'} (${sig.timeframe || 'M15'})`,
      `• Điểm vào (Entry): ${this.fmtPrice(sig.asset, sig.entryPrice ?? sig.price)}`,
      `• Cắt lỗ (SL): ${this.fmtPrice(sig.asset, sig.sl)}`,
      `• TP1: ${this.fmtPrice(sig.asset, sig.tp1)} | TP2: ${this.fmtPrice(sig.asset, sig.tp2)} | TP3: ${this.fmtPrice(sig.asset, sig.tp3)}`,
      `• Chất lượng: ${sig.score || 0}/100 (${sig.marketState || sig.waveType || 'TREND'})`,
      `• Thời gian: ${sig.time || ''}`
    ];
    this.enqueueMessage(lines.join('\n'), `MỞ ${sig.id || sig.pair}`, { attachDisclaimer: true });
  }

  fmtPipsAsGia(assetKey, pipsVal) {
    const p = Number(pipsVal) || 0;
    const sign = p > 0 ? '+' : (p < 0 ? '-' : '');
    const absP = Math.abs(p);
    const k = String(assetKey || '').toLowerCase();
    if (k === 'btc') return `${sign}${Math.round(absP * 10).toLocaleString('en-US')} điểm BTC`;
    if (k === 'xag') return `${sign}${(absP / 100).toFixed(2)} giá`;
    return `${sign}${(absP / 10).toFixed(1)} giá`;
  }

  notifyTradeUpdate({ event, trade, assetKey, pair, price, pnl }) {
    if (!trade) return;
    const dir = String(trade.type || '').toUpperCase();
    const headerMap = {
      BE_LOCK: `🛡️ DỜI SL HÒA VỐN • ${pair} ${dir}`,
      TP1: `✅ CHẠM TP1 (CHỐT 50% • KÉO SL DƯƠNG 🛡️) • ${pair} ${dir}`,
      TP2: `🎯 CHẠM TP2 (KHÓA SL VƯỢT TP1) • ${pair} ${dir}`,
      TP3: `🏆 CHẠM TP3 (TRỌN SÓNG) • ${pair} ${dir}`,
      TP2_SL_SECURED: `🛡️ CHỐT LÃI TP2 / SL DƯƠNG • ${pair} ${dir}`,
      TP1_SL_SECURED: `🛡️ CHỐT LÃI TP1 / SL DƯƠNG • ${pair} ${dir}`,
      BREAKEVEN: `🛡️ CHỐT HÒA VỐN / SL DƯƠNG • ${pair} ${dir}`,
      SL: `🛑 CHẠM CẮT LỖ AN TOÀN (SL) • ${pair} ${dir}`
    };
    const header = headerMap[event] || `🔔 CẬP NHẬT LỆNH • ${pair} ${dir}`;
    const lines = [
      header,
      `• Mã: ${trade.id || '-'} | Entry: ${this.fmtPrice(assetKey, trade.entry)}`,
      `• Giá hiện tại: ${this.fmtPrice(assetKey, price)} | SL hiện tại: ${this.fmtPrice(assetKey, trade.sl)}`
    ];
    if (pnl && Number.isFinite(Number(pnl.pips))) {
      const sign = Number(pnl.pips) >= 0 ? '+' : '';
      const giaTxt = this.fmtPipsAsGia(assetKey, pnl.pips);
      lines.push(`• Kết quả: ${giaTxt} (${sign}${pnl.pips} pips)`);
    }
    this.enqueueMessage(lines.join('\n'), `${event} ${trade.id || pair}`);
  }

  async sendTestMessage() {
    const vnTime = new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
    const text = [
      '🔔 TEST ZALO BOT 24/7 (SERVER RENDER)',
      `• Nick gửi: ${this.state.accountName || 'Nick Zalo phụ'}`,
      `• Nhóm nhận: ${this.state.targetGroupName || this.state.targetGroupId}`,
      `• Thời gian: ${vnTime} — Đã sẵn sàng tự động báo Tín hiệu / Xu hướng / Tin tức kèm Lưu ý tham khảo 24/7!`
    ].join('\n');
    await this.sendDirect(text, 'TEST 24/7', { attachDisclaimer: true, forceImage: true });
  }
}

module.exports = new ZaloBotManager();
