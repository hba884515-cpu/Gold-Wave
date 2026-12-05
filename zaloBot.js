const fs = require('fs');
const path = require('path');

let zca = null;
try {
  zca = require('zca-js');
} catch (err) {
  console.warn('[ZaloBot] zca-js chưa sẵn sàng:', err.message);
}

const SESSION_FILE = path.join(__dirname, 'zalo_bot_db.json');
const MAX_LOGS = 30;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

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
      lastTrendSlot: saved.lastTrendSlot || '',
      lastNewsDate: saved.lastNewsDate || '',
      notifiedNewsKeys: Array.isArray(saved.notifiedNewsKeys) ? saved.notifiedNewsKeys : [],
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
      lastTrendSlot: this.state.lastTrendSlot,
      lastNewsDate: this.state.lastNewsDate,
      notifiedNewsKeys: this.state.notifiedNewsKeys,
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

  setReportSettings({ autoTrend, autoNews }) {
    if (autoTrend !== undefined) this.state.autoTrend = Boolean(autoTrend);
    if (autoNews !== undefined) this.state.autoNews = Boolean(autoNews);
    this.persist();
    this.addLog(`Cập nhật nội dung: Xu hướng=${this.state.autoTrend ? 'BẬT' : 'TẮT'}, Tin tức=${this.state.autoNews ? 'BẬT' : 'TẮT'}`);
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

  enqueueMessage(text, label = 'TIN NHẮN') {
    if (!zca || !this.connected || !this.api) return false;
    if (!this.state.enabled || !this.state.targetGroupId) return false;
    this.sendQueue.push({ text, label });
    this.drainQueue();
    return true;
  }

  async sendDirect(text, label = 'TEST') {
    if (!zca || !this.connected || !this.api) {
      throw new Error('Nick Zalo phụ chưa đăng nhập trên server');
    }
    if (!this.state.targetGroupId) {
      throw new Error('Chưa chọn nhóm Zalo nhận tín hiệu');
    }
    try {
      await this.api.sendMessage(text, this.state.targetGroupId, zca.ThreadType.Group);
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
  }

  async drainQueue() {
    if (this.isSending) return;
    this.isSending = true;
    try {
      while (this.sendQueue.length > 0) {
        const item = this.sendQueue.shift();
        try {
          await this.sendDirect(item.text, item.label);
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

  formatTrendReport(states) {
    const vn = this.getVnClock();
    const lines = [`📊 BẢN TIN XU HƯỚNG THỊ TRƯỜNG • ${vn.hm} (${vn.dateStr})`];
    const order = [
      { key: 'xau', label: '🟡 VÀNG (XAU/USD)' },
      { key: 'btc', label: '🟠 BITCOIN (BTC/USD)' },
      { key: 'xag', label: '⚪ BẠC (XAG/USD)' }
    ];
    for (const item of order) {
      const s = states && states[item.key];
      if (!s || !s.ready) continue;
      const st = s.supertrend
        ? `ST ${s.supertrend.dir === 'BULL' ? 'Xanh ↑' : 'Đỏ ↓'} ${this.fmtPrice(item.key, s.supertrend.value)}`
        : '';
      const mtf = s.mtf && s.mtf.summary ? s.mtf.summary : '';
      const note = s.shouldEmit
        ? `✅ Đạt chuẩn vào ${s.direction} (${s.score}/100)`
        : (Array.isArray(s.blockReasons) && s.blockReasons[0] ? s.blockReasons[0] : `${s.score || 0}/100`);
      lines.push(
        `${item.label}: ${this.fmtPrice(item.key, s.livePrice)} | ${s.marketStateLabel || s.marketState}`,
        `   • EMA20: ${this.fmtPrice(item.key, s.ema20)} | ${st}${mtf ? ' | ' + mtf : ''}`,
        `   • Đánh giá: ${note}`
      );
    }
    return lines.join('\n');
  }

  formatNewsReport(newsData) {
    const vn = this.getVnClock();
    const outlook = (newsData && newsData.dailyOutlook) || {};
    const events = Array.isArray(newsData && newsData.events) ? newsData.events : [];
    const important = events
      .filter(e => /HIGH|MEDIUM/i.test(String(e.importance || e.impact || '')))
      .slice(0, 4);

    const lines = [`📰 PHÂN TÍCH TIN TỨC & VĨ MÔ • ${vn.dateStr} (${vn.hm})`];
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
      lines.push('• Hôm nay không có tin High Impact lớn, thị trường chạy chủ yếu theo kỹ thuật EMA/Supertrend.');
    }

    if (outlook.goldViewpointText) lines.push(`• Góc nhìn Vàng: ${outlook.goldViewpointText}`);
    if (outlook.riskWarning) lines.push(`• Lưu ý rủi ro: ${outlook.riskWarning}`);
    return lines.join('\n');
  }

  checkScheduledDigests({ states, newsData }) {
    if (!zca || !this.connected || !this.api) return;
    if (!this.state.enabled || !this.state.targetGroupId) return;

    const vn = this.getVnClock();
    const hmNum = vn.hour * 60 + vn.minute;

    if (this.state.autoTrend && states) {
      let slot = '';
      if (hmNum >= 8 * 60 + 30 && hmNum < 9 * 60) slot = `${vn.dateStr}_SANG`;
      else if (hmNum >= 14 * 60 && hmNum < 14 * 60 + 30) slot = `${vn.dateStr}_AU`;
      else if (hmNum >= 19 * 60 + 30 && hmNum < 20 * 60) slot = `${vn.dateStr}_MY`;

      if (slot && this.state.lastTrendSlot !== slot) {
        this.state.lastTrendSlot = slot;
        this.persist();
        this.enqueueMessage(this.formatTrendReport(states), `XU HƯỚNG ${slot}`);
      }
    }

    if (this.state.autoNews && newsData) {
      const events = Array.isArray(newsData.events) ? newsData.events : [];
      const releasedHigh = events.filter(e =>
        String(e.importance || e.impact || '').toUpperCase() === 'HIGH' &&
        e.actual && e.actual !== '-' &&
        String(e.dateStr || e.eventDate || '') === vn.dateStr
      );
      const knownKeys = new Set(this.state.notifiedNewsKeys || []);
      const newlyReleased = releasedHigh.filter(e => !knownKeys.has(`${e.id || e.title}:${e.actual}`));
      const needMorning = hmNum >= 8 * 60 + 30 && hmNum < 9 * 60 && this.state.lastNewsDate !== vn.dateStr;

      if (needMorning || newlyReleased.length > 0) {
        newlyReleased.forEach(e => knownKeys.add(`${e.id || e.title}:${e.actual}`));
        this.state.lastNewsDate = vn.dateStr;
        this.state.notifiedNewsKeys = Array.from(knownKeys).slice(-60);
        this.persist();
        this.enqueueMessage(this.formatNewsReport(newsData), 'PHÂN TÍCH TIN TỨC');
      }
    }
  }

  async sendTrendNow(states) {
    await this.sendDirect(this.formatTrendReport(states), 'XU HƯỚNG NGAY');
  }

  async sendNewsNow(newsData) {
    await this.sendDirect(this.formatNewsReport(newsData), 'TIN TỨC NGAY');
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
    this.enqueueMessage(lines.join('\n'), `MỞ ${sig.id || sig.pair}`);
  }

  notifyTradeUpdate({ event, trade, assetKey, pair, price, pnl }) {
    if (!trade) return;
    const dir = String(trade.type || '').toUpperCase();
    const headerMap = {
      BE_LOCK: `🛡️ DỜI SL HÒA VỐN BÙ PHÍ • ${pair} ${dir}`,
      TP1: `✅ CHẠM TP1 (DỜI SL DƯƠNG 🛡️) • ${pair} ${dir}`,
      TP2: `🎯 CHẠM TP2 (KHÓA SL TẠI TP1) • ${pair} ${dir}`,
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
      lines.push(`• Kết quả: ${sign}${pnl.pips} pips (${sign}$${Number(pnl.usd || 0).toLocaleString('en-US')})`);
    }
    this.enqueueMessage(lines.join('\n'), `${event} ${trade.id || pair}`);
  }

  async sendTestMessage() {
    const vnTime = new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
    const text = [
      '🔔 TEST ZALO BOT 24/7 (SERVER RENDER)',
      `• Nick gửi: ${this.state.accountName || 'Nick Zalo phụ'}`,
      `• Nhóm nhận: ${this.state.targetGroupName || this.state.targetGroupId}`,
      `• Thời gian: ${vnTime} — Đã sẵn sàng tự động báo Tín hiệu / Xu hướng / Tin tức kể cả khi tắt máy!`
    ].join('\n');
    await this.sendDirect(text, 'TEST 24/7');
  }
}

module.exports = new ZaloBotManager();
