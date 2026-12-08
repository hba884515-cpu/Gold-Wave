const fs = require('fs');
const path = require('path');

let zca = null;
try {
  zca = require('zca-js');
} catch (err) {
  console.warn('[ZaloBot] zca-js chưa sẵn sàng:', err.message);
}

const SESSION_FILE = path.join(__dirname, 'zalo_bot_db.json');
const DISCLAIMER_IMAGE_PATH = path.join(__dirname, 'assets', 'gold-wave-disclaimer.png');
const MAX_LOGS = 30;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const DEFAULT_DISCLAIMER_TEXT = [
  '━━━━━━━━━━━━━━━━━━',
  '⚠️ LƯU Ý THAM KHẢO (GOLD WAVE V8): Đây chỉ là phân tích & tín hiệu tự động từ ứng dụng Gold Wave V8 đang trong quá trình hoàn thiện. Mọi người vui lòng tham khảo, chủ động chắt lọc thông tin, kết hợp nhận định riêng và quản trị rủi ro cẩn thận trước khi vào lệnh. Xin cảm ơn & mong cả nhà thông cảm!'
].join('\n');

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

  async init() {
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
    if (!zca) {
      throw new Error('Thư viện zca-js chưa được cài đặt trên server');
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
      lastError: this.state.lastError,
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
    const eps = atr * 0.05;

    const rawCandidates = [
      s.ema20,
      s.ema50,
      s.lastSwingLow,
      s.lastSwingHigh,
      s.swBottom,
      s.swTop,
      s.supertrend && s.supertrend.value
    ].map(Number).filter(v => Number.isFinite(v) && v > 0);

    const supports = [...new Set(rawCandidates.filter(v => v < price - eps))].sort((a, b) => b - a);
    const resistances = [...new Set(rawCandidates.filter(v => v > price + eps))].sort((a, b) => a - b);

    const s1 = supports[0] || (price - atr * 1.15);
    const s2 = supports[1] && supports[1] < s1 - eps ? supports[1] : (s1 - atr * 1.25);
    const r1 = resistances[0] || (price + atr * 1.15);
    const r2 = resistances[1] && resistances[1] > r1 + eps ? resistances[1] : (r1 + atr * 1.25);

    const swBottom = Number.isFinite(Number(s.swBottom)) && Number(s.swBottom) > 0
      ? Math.min(Number(s.swBottom), s1)
      : s1;
    const swTop = Number.isFinite(Number(s.swTop)) && Number(s.swTop) > 0
      ? Math.max(Number(s.swTop), r1)
      : r1;

    return { s1, s2, r1, r2, swBottom, swTop, atr };
  }

  formatTrendReport(states, goldOpen = true) {
    const vn = this.getVnClock();
    const sessionTag = this.getSessionTag(vn.hour, vn.minute);
    const lines = [`📊 PHÂN TÍCH XU HƯỚNG & KỲ VỌNG SWING • ${sessionTag} • ${vn.hm} (${vn.dateStr})`];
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

      const lv = this.computeSwingLevels(item.key, s);
      const score = Number(s.score) || 0;
      const dir = String(s.direction || 'BUY').toUpperCase();
      const stateUp = String(s.marketState || '').toUpperCase();
      const priceNum = Number(s.livePrice) || 0;
      const ema20Num = Number(s.ema20) || priceNum;
      const isBuyBias = dir === 'BUY';
      const isSideway = /SIDEWAY|CHOP|RANGE|SW\b/.test(stateUp);
      const isPullback = !s.shouldEmit && score < 75 && (/PULLBACK/.test(stateUp) || Boolean(s.choch));
      const closedTag = (isMetal && !goldOpen) ? ' [Chốt tuần - Đang nghỉ]' : '';

      const ema20Str = this.fmtPrice(item.key, s.ema20);
      const ema50Str = s.ema50 ? this.fmtPrice(item.key, s.ema50) : '-';
      const stStr = s.supertrend
        ? `ST ${s.supertrend.dir === 'BULL' ? 'Xanh ↑' : 'Đỏ ↓'} ${this.fmtPrice(item.key, s.supertrend.value)}`
        : '';
      const mtfStr = s.mtf && s.mtf.summary ? s.mtf.summary : '';

      // 1. Giải thích xu hướng bằng ngôn ngữ dễ hiểu
      let trendPlain = '';
      if (isSideway) {
        trendPlain = `⏸️ ĐANG ĐI NGANG (SIDEWAY) trong hộp SW (${score}/100) — không có động lượng sóng rõ, không cần vào lệnh lúc này.`;
      } else if (isPullback) {
        const biasTxt = isBuyBias ? 'Xu hướng chính vẫn nghiêng TĂNG' : 'Xu hướng chính vẫn nghiêng GIẢM';
        const chochTxt = s.choch ? ' và đang có nhịp chỉnh/rung lắc ngắn hạn' : ' nhưng giá đang hồi kỹ thuật về vùng đệm';
        trendPlain = `${biasTxt}${chochTxt} (${score}/100).`;
      } else if (stateUp.includes('UPTREND') || isBuyBias) {
        trendPlain = `Đang TĂNG chủ đạo (${score}/100) — giá giữ trên EMA20 (${ema20Str}) & EMA50 (${ema50Str}), cấu trúc ${s.structure || 'HH/HL'} ủng hộ phe Mua.`;
      } else {
        trendPlain = `Đang GIẢM chủ đạo (${score}/100) — giá nằm dưới EMA20 (${ema20Str}) & EMA50 (${ema50Str}), cấu trúc ${s.structure || 'LH/LL'} ủng hộ phe Bán.`;
      }

      // 2. Kỳ vọng kiểu Swing / Hộp SW (2 chiều rõ ràng theo đúng vị thế giá thực tế)
      let swingExpect = '';
      if (isSideway) {
        swingExpect = `Giá đi ngang trong Hộp SW ${this.fmtPrice(item.key, lv.swBottom)} – ${this.fmtPrice(item.key, lv.swTop)} (EMA & Supertrend chưa đồng thuận sóng). Chỉ mở sóng mới khi nến đóng phá hẳn khỏi vùng ${this.fmtPrice(item.key, lv.s1)} – ${this.fmtPrice(item.key, lv.r1)}.`;
      } else if (isPullback || score < 70) {
        if (isBuyBias) {
          const confirmStep = priceNum < ema20Num
            ? `và đóng nến vượt lại EMA20 (${ema20Str})`
            : `và giữ vững quanh EMA20 (${ema20Str})`;
          swingExpect = `Nhịp hồi/giằng co vùng ${this.fmtPrice(item.key, lv.s1)} – ${this.fmtPrice(item.key, lv.r1)}. Nếu giữ trên Hỗ trợ ${this.fmtPrice(item.key, lv.s1)} ${confirmStep}, kỳ vọng bật lên ${this.fmtPrice(item.key, lv.r1)} → ${this.fmtPrice(item.key, lv.r2)}. Ngược lại nếu thủng ${this.fmtPrice(item.key, lv.s1)}, dễ lùi về ${this.fmtPrice(item.key, lv.s2)}.`;
        } else {
          const confirmStep = priceNum > ema20Num
            ? `và đóng nến xuống dưới lại EMA20 (${ema20Str})`
            : `và bị ép dưới EMA20 (${ema20Str})`;
          swingExpect = `Nhịp hồi/giằng co vùng ${this.fmtPrice(item.key, lv.s1)} – ${this.fmtPrice(item.key, lv.r1)}. Nếu giữ dưới Kháng cự ${this.fmtPrice(item.key, lv.r1)} ${confirmStep}, kỳ vọng ép xuống ${this.fmtPrice(item.key, lv.s1)} → ${this.fmtPrice(item.key, lv.s2)}.`;
        }
      } else if (isBuyBias) {
        swingExpect = `Giữ vững trên đệm EMA20 (${ema20Str}) / Hỗ trợ ${this.fmtPrice(item.key, lv.s1)}, kỳ vọng sóng Swing tiếp tục đẩy lên test Kháng cự ${this.fmtPrice(item.key, lv.r1)} (vượt đẹp hướng tới ${this.fmtPrice(item.key, lv.r2)}). Mất mốc ${this.fmtPrice(item.key, lv.s1)} mới suy yếu.`;
      } else {
        swingExpect = `Bị chặn dưới đệm EMA20 (${ema20Str}) / Kháng cự ${this.fmtPrice(item.key, lv.r1)}, kỳ vọng sóng Swing ép xuống Hỗ trợ ${this.fmtPrice(item.key, lv.s1)} (thủng tiếp hướng về ${this.fmtPrice(item.key, lv.s2)}).`;
      }

      // 3. Định hướng hành động cụ thể
      let actionLine = '';
      if (s.shouldEmit) {
        actionLine = `✅ Đạt chuẩn tín hiệu ${dir} (${score}/100) — theo dõi điểm Entry/TP/SL chi tiết ở tin báo lệnh.`;
      } else {
        const block0 = Array.isArray(s.blockReasons) && s.blockReasons[0] ? s.blockReasons[0] : '';
        if (isSideway) {
          actionLine = `⏸️ ĐANG SIDEWAY — KHÔNG CẦN VÀO LỆNH (đứng ngoài bảo toàn vốn, chờ phá vỡ rõ hộp ${this.fmtPrice(item.key, lv.s1)} – ${this.fmtPrice(item.key, lv.r1)} có động lượng mới đánh).`;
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
        `• Vùng Swing & Hộp SW: Hỗ trợ ${this.fmtPrice(item.key, lv.s1)} (${this.fmtPrice(item.key, lv.s2)}) | Kháng cự ${this.fmtPrice(item.key, lv.r1)} (${this.fmtPrice(item.key, lv.r2)})`,
        `• Kỳ vọng Swing: ${swingExpect}`,
        `• Hành động: ${actionLine}`
      );
    }

    if (!goldOpen || !hasGoldOrSilver) {
      lines.push('\n🕒 Lưu ý phiên: Vàng & Bạc đang nghỉ cuối tuần (tự mở lại 05:00 sáng Thứ 2 VN) — số liệu Vàng/Bạc ở trên là mốc chốt tuần tham khảo chuẩn bị phiên Á.');
    }
    return lines.join('\n');
  }

  formatNewsReport(newsData, headerTitle = null) {
    const vn = this.getVnClock();
    const outlook = (newsData && newsData.dailyOutlook) || {};
    const events = Array.isArray(newsData && newsData.events) ? newsData.events : [];
    const important = events
      .filter(e => /HIGH|MEDIUM/i.test(String(e.importance || e.impact || '')))
      .slice(0, 5);

    const title = headerTitle || `📰 PHÂN TÍCH TIN TỨC & VĨ MÔ • ${vn.dateStr} (${vn.hm})`;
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
      lines.push('• Không có tin High Impact lớn sắp công bố, giá chạy chủ yếu theo kỹ thuật EMA/Supertrend.');
    }

    if (outlook.goldViewpointText) lines.push(`• Góc nhìn Vàng: ${outlook.goldViewpointText}`);
    if (outlook.usdViewpointText) lines.push(`• Góc nhìn USD/DXY: ${outlook.usdViewpointText}`);
    if (outlook.riskWarning) lines.push(`• Lưu ý rủi ro: ${outlook.riskWarning}`);
    return lines.join('\n');
  }

  formatPreNewsAlert(ev, minsLeft) {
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
            this.formatPreNewsAlert(ev, Math.max(1, Math.round(diffMin))),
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
            this.formatNewsReport(newsData, `📰 CẬP NHẬT SỐ LIỆU TIN MẠNH • ${vn.dateStr} (${vn.hm})`),
            'TIN MẠNH RA SỐ',
            { attachDisclaimer: true }
          );
        } else if (needScheduledNews) {
          this.enqueueMessage(
            this.formatNewsReport(newsData, newsHeader),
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

  async sendNewsNow(newsData) {
    await this.sendDirect(this.formatNewsReport(newsData), 'TIN TỨC NGAY', { attachDisclaimer: true, forceImage: true });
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
