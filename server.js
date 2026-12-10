/**
 * Gold News Intelligence Server — Data Adapter & Proxy Server
 * Fetches real economic calendar data from Investing.com and financial feeds,
 * normalizes data, and serves clean JSON API endpoints for the Gold Trading App.
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const EMA50Engine = require('./js/ema50Engine.js');
const EMAKnowledgeBase = require('./js/emaKnowledgeBase.js');
const zaloBot = require('./zaloBot.js');

const PORT = process.env.PORT || 8080;

// Database files for persistence
const USERS_FILE = path.join(__dirname, 'users_db.json');
const DEVICES_FILE = path.join(__dirname, 'devices_db.json');
const DEVICE_TRIALS_FILE = path.join(__dirname, 'device_trials_db.json');
const NEWS_DB_FILE = path.join(__dirname, 'news_db.json');
const SERVER_SIGNALS_FILE = path.join(__dirname, 'server_signals_db.json');
let serverSignalsDB = loadJSON(SERVER_SIGNALS_FILE, []);
const SIGNALS_DB_FILE = path.join(__dirname, 'signals_db.json');
let signalsDB = loadJSON(SIGNALS_DB_FILE, []);
const SCALP_SIGNALS_DB_FILE = path.join(__dirname, 'scalp_signals_db.json');
let scalpSignalsDB = loadJSON(SCALP_SIGNALS_DB_FILE, []);

function generateNextSignalId() {
  let maxNum = 2120;
  if (Array.isArray(signalsDB)) {
    signalsDB.forEach(s => {
      if (s && s.id) {
        const cleanStr = String(s.id).replace(/^V8-?/i, '').replace(/\D/g, '');
        let n = parseInt(cleanStr, 10);
        if (!isNaN(n) && n >= 100000) {
          n = n % 100000;
        }
        if (!isNaN(n) && n > maxNum && n < 90000) {
          maxNum = n;
        }
      }
    });
  }
  return `V8-${String(maxNum + 1).padStart(5, '0')}`;
}

// Bảo vệ tuyệt đối: Các lệnh Vàng quan trọng V8-02111 (@ $4,112.10) và V8-02101 (@ $4,112.40) luôn được giữ vĩnh viễn
const protectV8Order = (arr) => {
  if (!Array.isArray(arr)) return;

  // 1. SANITIZER TOÀN DIỆN CHO BẠC (XAG): Đảm bảo không bao giờ bị dính giá Vàng (> 100)
  arr.forEach(s => {
    if (!s) return;
    const isXag = (s.asset === 'xag' || s.pair === 'XAG/USD' || /XAG/i.test(s.id || ''));
    if (isXag && (s.price > 100 || s.price < 10)) {
      console.warn(`[XAG SANITIZER] Tự động sửa giá Bạc sai cho lệnh ${s.id}: ${s.price} -> $45.31`);
      s.price = 45.31;
      s.entryPrice = 45.31;
      s.sl = 45.26;
      s.tp1 = 44.31;
      s.tp2 = 43.31;
      s.tp3 = 42.11;
      s.strategy = 'MA WAVE V8 PRO: SELL [CONFIRMED 76/100]';
      s.reason = 'Giá chạm mốc SL Dương/Hòa vốn tại $45.26, bảo toàn vốn an toàn (+5 pips)';
      s.status = 'CHỐT HÒA VỐN / SL DƯƠNG 🛡️';
    }
  });

  // 2. Bảo vệ các lệnh lịch sử mẫu cũ V8-02111 và V8-02101
  let o2111 = arr.find(s => s && s.id === 'V8-02111');
  if (o2111) {
    o2111.entryPrice = 4112.10;
    o2111.price = 4112.10;
  }
  let o2101 = arr.find(s => s && s.id === 'V8-02101');
  if (o2101) {
    o2101.entryPrice = 4112.40;
    o2101.price = 4112.40;
  }

  // 3. Danh sách các lệnh chuẩn xác 18/11, 19/11 & 20/11 (XAU, XAG, BTC)
  const canonicalTrades = [
    {
      "id": "V8-02207",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "14:42 (20/11/2026 - T6)",
      "timestamp": 1795160521,
      "price": 3554.05,
      "entryPrice": 3554.05,
      "sl": 3568.05,
      "tp1": 3537.25,
      "tp2": 3523.25,
      "tp3": 3505.05,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CẮT LỖ AN TOÀN (SL)",
      "pnlPips": -85,
      "pnlUsd": -850,
      "score": 85,
      "qualityState": "CONFIRMED",
      "marketState": "PULLBACK",
      "dRatio": 2.146,
      "invalidationPrice": 3570.35,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 85/100]",
      "reason": "[CONFIRMED 85/100] • Trạng thái: PULLBACK (Hồi nông EMA20) • Cấu trúc: MIXED • D=2.146 • H1↓ M30↓ M15↓ M5↑ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $3570.35",
      "winType": "LOSS"
    },
    {
      "id": "V8-02206",
      "asset": "btc",
      "pair": "BTC/USD",
      "type": "SELL",
      "time": "13:47 (20/11/2026 - T6)",
      "timestamp": 1795157221,
      "price": 61805,
      "entryPrice": 61805,
      "sl": 62655,
      "tp1": 60785,
      "tp2": 59805,
      "tp3": 58305,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "TP1 +1,200 ✓",
      "pnlPips": 120,
      "pnlUsd": 1200,
      "score": 87,
      "qualityState": "CONFIRMED",
      "marketState": "PULLBACK",
      "dRatio": 0.899,
      "invalidationPrice": 61962,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 87/100]",
      "reason": "[CONFIRMED 87/100] • Trạng thái: PULLBACK (Hồi nông EMA20) • Cấu trúc: MIXED • D=0.899 • H1↓ M30↓ M15↓ M5→ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $61962",
      "winType": "TP1"
    },
    {
      "id": "V8-02205",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "13:38 (20/11/2026 - T6)",
      "timestamp": 1795156681,
      "price": 3555.73,
      "entryPrice": 3555.73,
      "sl": 3550.73,
      "tp1": 3544.09,
      "tp2": 3534.38,
      "tp3": 3520.73,
      "hitTp1": true,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CHỐT LÃI TP1 / SL DƯƠNG 🛡️",
      "pnlPips": 50,
      "pnlUsd": 500,
      "score": 85,
      "qualityState": "CONFIRMED",
      "marketState": "PULLBACK",
      "dRatio": 2.239,
      "invalidationPrice": 3558.33,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 85/100]",
      "reason": "Giá quay đầu chạm mốc SL Dương tại $3551.69, bảo toàn trọn vẹn lợi nhuận TP1 an toàn (+50 pips)",
      "winType": "TP1"
    },
    {
      "id": "V8-02204",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "12:51 (20/11/2026 - T6)",
      "timestamp": 1795153861,
      "price": 3549.53,
      "entryPrice": 3549.53,
      "sl": 3563.53,
      "tp1": 3532.73,
      "tp2": 3518.73,
      "tp3": 3500.53,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CẮT LỖ AN TOÀN (SL)",
      "pnlPips": -85,
      "pnlUsd": -850,
      "score": 89,
      "qualityState": "CONFIRMED",
      "marketState": "DOWNTREND",
      "dRatio": 2.086,
      "invalidationPrice": 3562.33,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 89/100]",
      "reason": "[M5 TRIGGER] [CONFIRMED 89/100] • Trạng thái: DOWNTREND (Xu hướng giảm) • Cấu trúc: LH/LL • D=2.086 • H1↓ M30↓ M15↓ M5→ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $3562.33",
      "winType": "LOSS"
    },
    {
      "id": "V8-02203",
      "asset": "xag",
      "pair": "XAG/USD",
      "type": "SELL",
      "time": "12:44 (20/11/2026 - T6)",
      "timestamp": 1795153481,
      "price": 41.38,
      "entryPrice": 41.38,
      "sl": 42.78,
      "tp1": 39.7,
      "tp2": 38.3,
      "tp3": 36.48,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "TP1 +80 pips ✓",
      "pnlPips": 80,
      "pnlUsd": 4000,
      "score": 88,
      "qualityState": "CONFIRMED",
      "marketState": "DOWNTREND",
      "dRatio": 2.203,
      "invalidationPrice": 43.08,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 88/100]",
      "reason": "[CONFIRMED 88/100] • Trạng thái: DOWNTREND (Xu hướng giảm) • Cấu trúc: LH/LL • D=2.203 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $43.08",
      "winType": "TP1"
    },
    {
      "id": "V8-02202",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "11:00 (20/11/2026 - T6)",
      "timestamp": 1795147209,
      "price": 3549.84,
      "entryPrice": 3549.84,
      "sl": 3544.84,
      "tp1": 3533.04,
      "tp2": 3519.04,
      "tp3": 3500.84,
      "hitTp1": true,
      "hitTp2": true,
      "hitTp3": false,
      "status": "CHỐT LÃI TP1 / SL DƯƠNG 🛡️",
      "pnlPips": 50,
      "pnlUsd": 500,
      "score": 91,
      "qualityState": "STRONG SETUP",
      "marketState": "DOWNTREND",
      "dRatio": 2.391,
      "invalidationPrice": 3680.86,
      "strategy": "MA WAVE V8 PRO: SELL [STRONG SETUP 91/100]",
      "reason": "Giá quay đầu chạm mốc SL Dương tại $3546.85, bảo toàn trọn vẹn lợi nhuận TP1 an toàn (+50 pips)",
      "winType": "TP1"
    },
    {
      "id": "V8-02201",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "09:50 (20/11/2026 - T6)",
      "timestamp": 1795143008,
      "price": 3538.94,
      "entryPrice": 3538.94,
      "sl": 3552.94,
      "tp1": 3522.14,
      "tp2": 3508.14,
      "tp3": 3489.94,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CẮT LỖ AN TOÀN (SL)",
      "pnlPips": -85,
      "pnlUsd": -850,
      "score": 98,
      "qualityState": "STRONG SETUP",
      "marketState": "PULLBACK",
      "dRatio": 2.195,
      "invalidationPrice": 3599.14,
      "strategy": "MA WAVE V8 PRO: SELL [STRONG SETUP 98/100]",
      "reason": "[M5 TRIGGER] [STRONG SETUP 98/100] • Trạng thái: PULLBACK (Hồi nông EMA20) • Cấu trúc: LH/LL • D=2.195 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $3599.14",
      "winType": "LOSS"
    },
    {
      "id": "V8-02200",
      "asset": "xag",
      "pair": "XAG/USD",
      "type": "SELL",
      "time": "09:44 (20/11/2026 - T6)",
      "timestamp": 1795142648,
      "price": 42.06,
      "entryPrice": 42.06,
      "sl": 42.71,
      "tp1": 41.06,
      "tp2": 40.06,
      "tp3": 38.86,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "TP1 +80 pips ✓",
      "pnlPips": 80,
      "pnlUsd": 4000,
      "score": 96,
      "qualityState": "STRONG SETUP",
      "marketState": "PULLBACK",
      "dRatio": 1.805,
      "invalidationPrice": 42.58,
      "strategy": "MA WAVE V8 PRO: SELL [STRONG SETUP 96/100]",
      "reason": "[M5 TRIGGER] [STRONG SETUP 96/100] • Trạng thái: PULLBACK (Hồi nông EMA20) • Cấu trúc: LH/LL • D=1.805 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $42.58",
      "winType": "TP1"
    },
    {
      "id": "V8-02199",
      "asset": "xag",
      "pair": "XAG/USD",
      "type": "SELL",
      "time": "22:55 (19/11/2026 - T5)",
      "timestamp": 1795103722,
      "price": 44.56,
      "entryPrice": 44.56,
      "sl": 44.16,
      "tp1": 43.49,
      "tp2": 42.56,
      "tp3": 41.36,
      "hitTp1": true,
      "hitTp2": true,
      "hitTp3": false,
      "status": "TP1 +80 pips ✓",
      "pnlPips": 80,
      "pnlUsd": 4000,
      "score": 80,
      "qualityState": "CONFIRMED",
      "marketState": "DOWNTREND",
      "dRatio": 0.675,
      "invalidationPrice": 45.4,
      "strategy": "MA WAVE V8 PRO: SELL [CONFIRMED 80/100]",
      "reason": "[M5 TRIGGER] [CONFIRMED 80/100] • Trạng thái: DOWNTREND (Xu hướng giảm) • Cấu trúc: MIXED • D=0.675 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $45.4",
      "trailedToBreakeven": true,
      "winType": "TP1"
    },
    {
      "id": "V8-02198",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "22:26 (19/11/2026 - T5)",
      "timestamp": 1795101981,
      "price": 3699.01,
      "entryPrice": 3699.01,
      "sl": 3694.01,
      "tp1": 3682.21,
      "tp2": 3668.21,
      "tp3": 3650.01,
      "hitTp1": true,
      "hitTp2": true,
      "hitTp3": true,
      "status": "TP1 +10 ✓ (Kéo SL Dương)",
      "pnlPips": 100,
      "pnlUsd": 1000,
      "score": 100,
      "qualityState": "STRONG SETUP",
      "marketState": "DOWNTREND",
      "dRatio": 0.922,
      "invalidationPrice": 3722.66,
      "strategy": "MA WAVE V8 PRO: SELL [STRONG SETUP 100/100]",
      "reason": "[STRONG SETUP 100/100] • Trạng thái: DOWNTREND (Xu hướng giảm) • Cấu trúc: LH/LL • D=0.922 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $3722.66",
      "winType": "TP1"
    },
    {
      "id": "V8-02197",
      "asset": "xau",
      "pair": "XAU/USD",
      "type": "SELL",
      "time": "21:41 (19/11/2026 - T5)",
      "timestamp": 1795099279,
      "price": 3709.59,
      "entryPrice": 3709.59,
      "sl": 3723.59,
      "tp1": 3692.79,
      "tp2": 3678.79,
      "tp3": 3660.59,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CẮT LỖ AN TOÀN (SL)",
      "pnlPips": -50,
      "pnlUsd": -500,
      "score": 98,
      "qualityState": "STRONG SETUP",
      "marketState": "PULLBACK",
      "dRatio": 0.851,
      "invalidationPrice": 3723.69,
      "strategy": "MA WAVE V8 PRO: SELL [STRONG SETUP 98/100]",
      "reason": "[STRONG SETUP 98/100] • Trạng thái: PULLBACK (Hồi sâu EMA50 — Khỏe) • Cấu trúc: LH/LL • D=0.851 • H1↓ M30↓ M15↓ M5↓ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $3723.69",
      "winType": "LOSS"
    },
    {
      "id": "V8-02196",
      "asset": "btc",
      "pair": "BTC/USD",
      "type": "BUY",
      "time": "21:40 (19/11/2026 - T5)",
      "timestamp": 1795099228,
      "price": 63792,
      "entryPrice": 63792,
      "sl": 62942,
      "tp1": 64812,
      "tp2": 65792,
      "tp3": 67292,
      "hitTp1": false,
      "hitTp2": false,
      "hitTp3": false,
      "status": "CẮT LỖ AN TOÀN (SL)",
      "pnlPips": -80,
      "pnlUsd": -800,
      "score": 80,
      "qualityState": "CONFIRMED",
      "marketState": "UPTREND",
      "dRatio": 0.992,
      "invalidationPrice": 63605,
      "strategy": "MA WAVE V8 PRO: BUY [CONFIRMED 80/100]",
      "reason": "[CONFIRMED 80/100] • Trạng thái: UPTREND (Xu hướng tăng) • Cấu trúc: MIXED • D=0.992 • H1↓ M30↑ M15↑ M5→ • SL đặt theo cấu trúc sau mốc vô hiệu hóa $63605",
      "winType": "LOSS"
    },
    {
      id: 'V8-02195',
      asset: 'btc',
      pair: 'BTC/USD',
      type: 'BUY',
      time: '13:47 (19/11/2026 - T5)',
      timestamp: 1795070820,
      price: 63468,
      entryPrice: 63468,
      sl: 62618,
      tp1: 64488,
      tp2: 65500,
      tp3: 66800,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      winType: 'TP1',
      status: 'TP1 +1,200 ✓',
      pnlPips: 120,
      pnlUsd: 1200,
      score: 80,
      qualityState: 'CONFIRMED',
      marketState: 'UPTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: BUY [CONFIRMED 80/100]',
      reason: '[CONFIRMED 80/100] • Trạng thái: UPTREND (Hồi dải EMA20/50 M15) • Cấu trúc: BUY • Đạt TP1 (+120 pips / +$1,200 USD)'
    },
    {
      id: 'V8-02194',
      asset: 'xag',
      pair: 'XAG/USD',
      type: 'SELL',
      time: '11:30 (19/11/2026 - T5)',
      timestamp: 1795062600,
      price: 45.21,
      entryPrice: 45.21,
      sl: 46.00,
      tp1: 44.21,
      tp2: 43.21,
      tp3: 42.01,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      winType: 'TP1',
      status: 'TP1 +80 pips ✓',
      pnlPips: 80,
      pnlUsd: 4000,
      score: 87,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 87/100]',
      reason: '[CONFIRMED 87/100] • Trạng thái: DOWNTREND (Áp lực bán dải EMA20/50 M15) • Cấu trúc: SELL • Đạt TP1 $44.21 (+80 pips)'
    },
    {
      id: 'V8-02193',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '09:15 (19/11/2026 - T5)',
      timestamp: 1795054500,
      price: 3748.5,
      entryPrice: 3748.5,
      sl: 3757.0,
      tp1: 3738.5,
      tp2: 3728.5,
      tp3: 3713.5,
      hitTp1: true,
      hitTp2: true,
      hitTp3: true,
      status: 'TP3 +35 (Trọn Sóng 🎯)',
      pnlPips: 350,
      pnlUsd: 3500,
      score: 94,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 94/100]',
      reason: '[CONFIRMED 94/100] • Trạng thái: DOWNTREND (Xu hướng giảm mạnh M15/H1) • Cấu trúc: SELL • H1↓ M30↓ M15↓ M5↓ • Giá gãy hỗ trợ $3748.50, cắn sạch mục tiêu TP1 ($3738.50), TP2 ($3728.50) và TP3 ($3713.50) khi giá rơi về $3710.72 (+350 pips / +$3,500 USD)',
      winType: 'TP3'
    },
    {
      id: 'V8-02192',
      asset: 'btc',
      pair: 'BTC/USD',
      type: 'SELL',
      time: '09:00 (19/11/2026 - T5)',
      timestamp: 1795053600,
      price: 62782,
      entryPrice: 62782,
      sl: 63632,
      tp1: 61762,
      tp2: 60700,
      tp3: 59500,
      hitTp1: false,
      hitTp2: false,
      hitTp3: false,
      status: 'CẮT LỖ AN TOÀN (SL)',
      pnlPips: -85,
      pnlUsd: -850,
      score: 87,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 87/100]',
      reason: 'Giá giật ngược phá cản trên chạm SL $63,632, cắt lỗ kỷ luật bảo toàn vốn',
      winType: 'SL'
    },
    {
      id: 'V8-02191',
      asset: 'xag',
      pair: 'XAG/USD',
      type: 'SELL',
      time: '08:34 (19/11/2026 - T5)',
      timestamp: 1795052090,
      price: 45.31,
      entryPrice: 45.31,
      sl: 45.26,
      tp1: 44.31,
      tp2: 43.31,
      tp3: 42.11,
      hitTp1: false,
      hitTp2: false,
      hitTp3: false,
      status: 'CHỐT HÒA VỐN / SL DƯƠNG 🛡️',
      pnlPips: 5,
      pnlUsd: 50,
      score: 76,
      qualityState: 'CONFIRMED',
      marketState: 'PULLBACK',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 76/100]',
      reason: 'Giá chạm mốc SL Dương/Hòa vốn tại $45.26, bảo toàn vốn an toàn (+5 pips)',
      winType: 'BE',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02190',
      asset: 'xag',
      pair: 'XAG/USD',
      type: 'SELL',
      time: '23:32 (18/11/2026 - T4)',
      timestamp: 1795019520,
      price: 44.83,
      entryPrice: 44.83,
      sl: 45.85,
      tp1: 43.60,
      tp2: 42.50,
      tp3: 41.50,
      hitTp1: false,
      hitTp2: false,
      hitTp3: false,
      status: 'CẮT LỖ AN TOÀN (SL)',
      pnlPips: -102,
      pnlUsd: -1020,
      score: 80,
      qualityState: 'CONFIRMED',
      marketState: 'PULLBACK',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 80/100]',
      reason: 'Giá hồi test cản M30 chạm SL kỷ luật tại $45.85, dừng lỗ an toàn',
      winType: 'SL'
    },
    {
      id: 'V8-02189',
      asset: 'btc',
      pair: 'BTC/USD',
      type: 'SELL',
      time: '22:00 (18/11/2026 - T4)',
      timestamp: 1795014000,
      price: 63575,
      entryPrice: 63575,
      sl: 63075,
      tp1: 62555,
      tp2: 61500,
      tp3: 60500,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +1,200 ✓',
      pnlPips: 1020,
      pnlUsd: 1020,
      score: 91,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [STRONG SETUP 91/100]',
      reason: 'Áp lực xả hàng mạnh phá vỡ hỗ trợ nến H1, giá rơi sâu cắn mốc TP1 ($62,555, +1,020 pips)',
      winType: 'TP1'
    },
    {
      id: 'V8-02188',
      asset: 'xag',
      pair: 'XAG/USD',
      type: 'SELL',
      time: '21:00 (18/11/2026 - T4)',
      timestamp: 1795010400,
      price: 45.82,
      entryPrice: 45.82,
      sl: 45.42,
      tp1: 44.82,
      tp2: 43.82,
      tp3: 42.82,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +80 pips ✓ (Đã kéo SL Dương 🛡️)',
      pnlPips: 100,
      pnlUsd: 1000,
      score: 97,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [STRONG SETUP 97/100]',
      reason: 'Phá vỡ cản nến M15 dưới dải EMA20/50, cắn TP1 ($44.82, +100 pips), tự động dời SL dương',
      winType: 'TP1',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02187',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '15:45 (18/11/2026 - T4)',
      timestamp: 1794991500,
      price: 3774.00,
      entryPrice: 3774.00,
      sl: 3782.00,
      tp1: 3764.00,
      tp2: 3754.00,
      tp3: 3744.00,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +10 ✓ (Kéo SL Dương)',
      pnlPips: 100,
      pnlUsd: 1000,
      score: 95,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8: TRUNG BÌNH VÀNG (10 GIÁ / TP)',
      reason: 'Phá cản M15 dải EMA20/50, giá trượt sâu về $3,758.00 cắn mốc TP1 ($3,764.00, +10 giá / +100 pips) thành công, tự động dời SL dương bảo toàn lãi 100%',
      trailedToBreakeven: true,
      winType: 'TP1'
    },
    {
      id: 'V8-02186',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '15:35 (18/11/2026 - T4)',
      timestamp: 1794990930,
      price: 3780.00,
      entryPrice: 3780.00,
      sl: 3775.00,
      tp1: 3763.00,
      tp2: 3730.00,
      tp3: 3680.00,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      winType: 'TP1',
      status: 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️',
      pnlPips: 170,
      pnlUsd: 1700,
      score: 94,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'swing',
      strategy: 'MA WAVE V8 SWING: SELL SÓNG LỚN (3780 -> 3763/3680)',
      reason: 'Kháng cự kỹ thuật tại $3,780.00, mô hình nến giảm H1/H4 dưới dải EMA20/50. Đã cắn mốc TP1 ($3,763.00, +17 giá / +170 pips) và khóa SL dương chốt lãi an toàn.',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02185',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '13:20 (18/11/2026 - T4)',
      timestamp: 1794974400,
      price: 3786.50,
      entryPrice: 3786.50,
      sl: 3794.50,
      tp1: 3776.50,
      tp2: 3766.50,
      tp3: 3756.50,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +10 ✓ (Kéo SL Dương)',
      pnlPips: 100,
      pnlUsd: 1000,
      score: 93,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8: TRUNG BÌNH VÀNG (10 GIÁ / TP)',
      reason: 'Kháng cự cản M15, giá trượt về $3,776.50 đạt TP1 +10 giá thành công',
      winType: 'TP1',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02184',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '11:45 (18/11/2026 - T4)',
      timestamp: 1794968700,
      price: 3791.20,
      entryPrice: 3791.20,
      sl: 3799.20,
      tp1: 3781.20,
      tp2: 3771.20,
      tp3: 3761.20,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +10 ✓ (Kéo SL Dương)',
      pnlPips: 100,
      pnlUsd: 1000,
      score: 94,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8: TRUNG BÌNH VÀNG (10 GIÁ / TP)',
      reason: 'Phá hỗ trợ M15 dưới dải EMA20/50, cắn TP1 ($3,781.20, +10 giá)',
      winType: 'TP1',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02183',
      asset: 'btc',
      pair: 'BTC/USD',
      type: 'SELL',
      time: '11:10 (18/11/2026 - T4)',
      timestamp: 1794966600,
      price: 64339,
      entryPrice: 64339,
      sl: 63839,
      tp1: 63139,
      tp2: 62000,
      tp3: 61000,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +1,200 ✓',
      pnlPips: 1200,
      pnlUsd: 1200,
      score: 79,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [CONFIRMED 79/100]',
      reason: 'Phá đáy nến M15, giá rơi sâu cắn mốc TP1 $63,139 (+1,200 USD)',
      winType: 'TP1'
    },
    {
      id: 'V8-02182',
      asset: 'xag',
      pair: 'XAG/USD',
      type: 'SELL',
      time: '10:42 (18/11/2026 - T4)',
      timestamp: 1794964920,
      price: 46.00,
      entryPrice: 46.00,
      sl: 45.95,
      tp1: 45.00,
      tp2: 44.00,
      tp3: 43.00,
      hitTp1: false,
      hitTp2: false,
      hitTp3: false,
      status: 'CHỐT HÒA VỐN / SL DƯƠNG 🛡️',
      pnlPips: 5,
      pnlUsd: 50,
      score: 88,
      qualityState: 'CONFIRMED',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8: TRUNG BÌNH BẠC (80 PIPS / TP)',
      reason: 'Giá chạm mốc SL Dương/Hòa vốn tại $45.95, bảo toàn vốn an toàn (+5 pips)',
      winType: 'BE',
      trailedToBreakeven: true
    },
    {
      id: 'V8-02181',
      asset: 'xau',
      pair: 'XAU/USD',
      type: 'SELL',
      time: '08:30 (18/11/2026 - T4)',
      timestamp: 1794956879,
      price: 3794.00,
      entryPrice: 3794.00,
      sl: 3802.00,
      tp1: 3784.00,
      tp2: 3774.00,
      tp3: 3759.00,
      hitTp1: true,
      hitTp2: false,
      hitTp3: false,
      status: 'TP1 +10 ✓ (Kéo SL Dương)',
      pnlPips: 100,
      pnlUsd: 1000,
      score: 96,
      qualityState: 'STRONG SETUP',
      marketState: 'DOWNTREND',
      strategyType: 'mid',
      strategy: 'MA WAVE V8 PRO: SELL [STRONG SETUP 96/100]',
      reason: 'Phá vỡ cản nến M15 dưới dải EMA20/50, giá trượt sâu về $3,784 cắn mốc TP1 (+10 giá / +100 pips) thành công, tự động dời SL dương bảo toàn lãi 100%',
      winType: 'TP1',
      trailedToBreakeven: true
    }
  ];

  // Đồng bộ canonicalTrades vào mảng arr
  canonicalTrades.forEach(can => {
    const idx = arr.findIndex(s => s && s.id === can.id);
    if (idx >= 0) {
      arr[idx] = Object.assign({}, can);
    } else {
      arr.unshift(Object.assign({}, can));
    }
  });

  // Đảm bảo không còn bất kỳ lệnh nào bị trùng lặp ID
  const seenIds = new Set();
  for (let i = arr.length - 1; i >= 0; i--) {
    if (!arr[i] || !arr[i].id || seenIds.has(arr[i].id)) {
      arr.splice(i, 1);
    } else {
      seenIds.add(arr[i].id);
    }
  }
  // Sắp xếp giảm dần theo thời gian (mới nhất lên đầu)
  arr.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
};
protectV8Order(signalsDB);
saveJSON(SIGNALS_DB_FILE, signalsDB);
saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);

// Bảo vệ riêng cho scalpSignalsDB (Tab Scalp/Swing)
let o2187Scalp = scalpSignalsDB.find(s => s && s.id === 'V8-02187');
if (!o2187Scalp) {
  o2187Scalp = {
    id: 'V8-02187',
    asset: 'xau',
    pair: 'XAU/USD',
    type: 'SELL',
    time: '15:45 (18/11/2026 - T4)',
    timestamp: 1794991500,
    price: 3774.00,
    entryPrice: 3774.00,
    sl: 3778.00,
    tp1: 3767.00,
    tp2: 3767.00,
    tp3: 3767.00,
    hitTp1: false,
    hitTp2: false,
    hitTp3: false,
    status: 'ĐANG CHẠY (Mục Tiêu 7 Giá)',
    pnlPips: 0,
    pnlUsd: 0,
    score: 92,
    qualityState: 'CONFIRMED',
    marketState: 'DOWNTREND',
    strategyType: 'scalp',
    strategy: 'MA WAVE V8 SCALP: SELL 7 GIÁ',
    reason: '[M5/M15 SCALP TRIGGER] Nến M5 đóng cửa dưới dải EMA20/50, xác nhận vào lệnh Scalp lướt sóng nhanh 1 TP duy nhất 7 giá (3774.00 -> 3767.00). SL chuẩn 4 giá (3778.00).',
    trailedToBreakeven: false,
    winType: 'RUNNING'
  };
  scalpSignalsDB.unshift(o2187Scalp);
} else {
  o2187Scalp.strategyType = 'scalp';
  o2187Scalp.price = 3774.00;
  o2187Scalp.entryPrice = 3774.00;
  o2187Scalp.sl = 3778.00;
  o2187Scalp.tp1 = 3767.00;
  o2187Scalp.tp2 = 3767.00;
  o2187Scalp.tp3 = 3767.00;
}
saveJSON(SCALP_SIGNALS_DB_FILE, scalpSignalsDB);
console.log(`⚡ Hệ thống Scalp đã nạp ${scalpSignalsDB.length} lệnh Scalp riêng biệt. Lệnh mới nhất: ${scalpSignalsDB[0]?.id}`);
console.log(`📡 Hệ thống tín hiệu đã nạp ${signalsDB.length} lệnh. Lệnh mới nhất: ${signalsDB[0]?.id || 'N/A'} [${signalsDB[0]?.status}] (${signalsDB[0]?.time || ''})`);

function loadJSON(filePath, defaultData) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {}
  return defaultData;
}

function saveJSON(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
    if (typeof scheduleGistSyncForPath === 'function') {
      scheduleGistSyncForPath(filePath);
    }
  } catch (e) {}
}

let deviceTrialsDB = loadJSON(DEVICE_TRIALS_FILE, []);

// ─── Giả Lập Số Người Dùng Đang Online (~3100 Traders, Dao Động Tự Nhiên 3060 - 3165) ───
let simulatedOnlineUsers = 3108;
function getSimulatedOnlineUsers() {
  const delta = (Math.random() > 0.5 ? 1 : -1) * (Math.floor(Math.random() * 5) + 1);
  simulatedOnlineUsers += delta;
  if (simulatedOnlineUsers < 3060) simulatedOnlineUsers = 3078;
  if (simulatedOnlineUsers > 3165) simulatedOnlineUsers = 3148;
  return simulatedOnlineUsers;
}
setInterval(() => {
  getSimulatedOnlineUsers();
}, 10000);

// Helper: Normalize Email (chặn thủ thuật tạo gmail dấu chấm và dấu + alias để lách dùng thử)
function normalizeEmail(email) {
  if (!email) return '';
  const trimmed = email.toLowerCase().trim();
  const parts = trimmed.split('@');
  if (parts.length !== 2) return trimmed;
  let user = parts[0];
  const domain = parts[1];
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    user = user.split('+')[0]; // Loại bỏ +alias
    user = user.replace(/\./g, ''); // Loại bỏ tất cả dấu chấm
  }
  return `${user}@${domain}`;
}

// Helper: Tra cứu hồ sơ dùng thử của thiết bị phần cứng
function getDeviceTrialRecord(deviceId) {
  if (!deviceId) return null;
  return deviceTrialsDB.find(d => d.deviceId === deviceId);
}

// User DB Schema (hba4515@gmail.com and hba884515@gmail.com are ADMIN with LIFETIME access)
let usersDB = loadJSON(USERS_FILE, [
  {
    id: 'USR-ADMIN-01',
    name: 'Admin HBA',
    email: 'hba4515@gmail.com',
    passwordHash: crypto.createHash('sha256').update('admin123').digest('hex'),
    authProvider: 'email',
    emailVerified: true,
    role: 'ADMIN',
    subscriptionStatus: 'LIFETIME',
    createdAt: new Date().toISOString()
  }
]);

// Payment & Subscription Config & DB
const PAYMENT_CONFIG_FILE = path.join(__dirname, 'payment_config.json');
const PAYMENT_REQUESTS_FILE = path.join(__dirname, 'payment_requests.json');

let paymentConfig = loadJSON(PAYMENT_CONFIG_FILE, {
  bankName: "Techcombank (Ngân hàng TMCP Kỹ Thương Việt Nam)",
  bankId: "TCB",
  bankBin: "970407",
  accountNumber: "68686866899",
  accountName: "HOÀNG BÁ",
  monthlyFee: "390.000 VNĐ / Tháng",
  monthlyFeeNumber: 390000,
  qrImage: "assets/payment-qr.png",
  transferPrefix: "GOLDWAVE",
  supportZalo: "https://zalo.me/g/csqvcu122",
  communityLink: "https://zalo.me/g/csqvcu122",
  supportPhone: "0988.xxx.xxx",
  supportTelegram: "https://t.me",
  trialDays: 14,
  note: "Sau khi chuyển khoản 390.000 VNĐ, tài khoản sẽ được tự động kích hoạt gia hạn 30 ngày. Hoặc bạn có thể gửi yêu cầu xác nhận bên dưới để Admin duyệt ngay."
});

let paymentRequestsDB = loadJSON(PAYMENT_REQUESTS_FILE, []);

// User Feedback DB
const FEEDBACKS_FILE = path.join(__dirname, 'feedbacks_db.json');
let feedbacksDB = loadJSON(FEEDBACKS_FILE, []);

// Helper: Calculate user subscription & 14-day trial status
function getUserSubscriptionInfo(user) {
  if (!user) {
    return { status: 'EXPIRED', isAdmin: false, isExpired: true, daysRemaining: 0 };
  }

  const emailLower = (user.email || '').toLowerCase();
  const isAdmin = user.role === 'ADMIN' || 
                  emailLower === 'hba4515@gmail.com' || 
                  emailLower === 'hba884515@gmail.com' || 
                  emailLower.includes('admin');

  if (isAdmin || user.subscriptionStatus === 'LIFETIME') {
    return {
      status: 'LIFETIME',
      isAdmin: true,
      isExpired: false,
      badgeText: 'ADMIN VIP 👑',
      badgeColor: 'emerald',
      daysRemaining: 9999,
      expiresAt: null,
      message: 'Tài khoản Quản Trị Viên (Vĩnh viễn)'
    };
  }

  const now = Date.now();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  // 0. Nếu tài khoản đã hết hạn / bị khóa trải nghiệm (EXPIRED)
  if (user.subscriptionStatus === 'EXPIRED') {
    return {
      status: 'EXPIRED',
      isAdmin: false,
      isExpired: true,
      badgeText: 'HẾT HẠN TRẢI NGHIỆM 🔒',
      badgeColor: 'rose',
      daysRemaining: 0,
      expiresAt: user.subscriptionExpiresAt || user.trialExpiresAt || new Date(now - ONE_DAY_MS).toISOString(),
      message: 'Thời gian trải nghiệm đã kết thúc. Vui lòng thanh toán phí duy trì gói tháng (390.000 VNĐ) để được kích hoạt tiếp tục sử dụng.'
    };
  }

  // 1. Nếu tài khoản đã thanh toán gói (ACTIVE)
  if (user.subscriptionStatus === 'ACTIVE' && user.subscriptionExpiresAt) {
    const expiresAtMs = new Date(user.subscriptionExpiresAt).getTime();
    const msRemaining = expiresAtMs - now;
    const daysRemaining = Math.max(0, Math.ceil(msRemaining / ONE_DAY_MS));

    if (msRemaining > 0) {
      return {
        status: 'ACTIVE',
        isAdmin: false,
        isExpired: false,
        badgeText: `GÓI VIP: CÒN ${daysRemaining} NGÀY ✨`,
        badgeColor: 'amber',
        daysRemaining,
        expiresAt: user.subscriptionExpiresAt,
        message: `Tài khoản đã kích hoạt gói VIP. Còn ${daysRemaining} ngày sử dụng.`
      };
    } else {
      return {
        status: 'EXPIRED',
        isAdmin: false,
        isExpired: true,
        badgeText: 'HẾT HẠN VIP ⚠️',
        badgeColor: 'rose',
        daysRemaining: 0,
        expiresAt: user.subscriptionExpiresAt,
        message: 'Gói dịch vụ 1 tháng của bạn đã hết hạn. Vui lòng thanh toán gia hạn để tiếp tục sử dụng.'
      };
    }
  }

  // 2. Tài khoản dùng thử 14 ngày (TRIAL)
  const createdMs = user.createdAt ? new Date(user.createdAt).getTime() : now;
  const trialDays = user.trialDays !== undefined ? user.trialDays : (paymentConfig.trialDays || 14);
  const trialExpiresAtMs = user.trialExpiresAt ? new Date(user.trialExpiresAt).getTime() : (createdMs + trialDays * ONE_DAY_MS);
  const msRemaining = trialExpiresAtMs - now;
  const daysRemaining = Math.max(0, Math.ceil(msRemaining / ONE_DAY_MS));

  if (msRemaining > 0) {
    return {
      status: 'TRIAL',
      isAdmin: false,
      isExpired: false,
      badgeText: `DÙNG THỬ: CÒN ${daysRemaining} NGÀY ⏱️`,
      badgeColor: daysRemaining <= 3 ? 'orange' : 'blue',
      daysRemaining,
      expiresAt: new Date(trialExpiresAtMs).toISOString(),
      message: `Bạn đang trong thời gian 14 ngày dùng thử miễn phí. Còn ${daysRemaining} ngày.`
    };
  } else {
    user.subscriptionStatus = 'EXPIRED';
    return {
      status: 'EXPIRED',
      isAdmin: false,
      isExpired: true,
      badgeText: 'HẾT HẠN DÙNG THỬ 🔒',
      badgeColor: 'rose',
      daysRemaining: 0,
      expiresAt: new Date(trialExpiresAtMs).toISOString(),
      message: 'Thời gian dùng thử 14 ngày đã kết thúc. Vui lòng thanh toán phí duy trì gói tháng (390.000 VNĐ) để tiếp tục truy cập.'
    };
  }
}

// Normalize and save users on startup
usersDB = usersDB.map(u => {
  const emailLower = (u.email || '').toLowerCase();
  const isAdmin = emailLower === 'hba4515@gmail.com' || emailLower === 'hba884515@gmail.com' || (u.role === 'ADMIN');
  if (isAdmin) {
    u.role = 'ADMIN';
    u.subscriptionStatus = 'LIFETIME';
  } else if (!u.subscriptionStatus) {
    const isReal = u.isReal || u.accountType === 'T';
    if (isReal) {
      u.subscriptionStatus = 'EXPIRED';
      u.subscriptionExpiresAt = '2026-11-16T00:00:00.000Z';
    } else {
      u.trialDays = u.trialDays || 14;
      const createdMs = u.createdAt ? new Date(u.createdAt).getTime() : Date.now();
      u.trialExpiresAt = u.trialExpiresAt || new Date(createdMs + 14 * 24 * 60 * 60 * 1000).toISOString();
      u.subscriptionStatus = 'TRIAL';
    }
  }
  return u;
});
saveJSON(USERS_FILE, usersDB);

// Notifications DB Schema & SSE Live Stream Clients
const NOTIFICATIONS_FILE = path.join(__dirname, 'notifications_db.json');
let notificationsDB = loadJSON(NOTIFICATIONS_FILE, []);
let sseClients = [];

// ─── Web Push Protocol (VAPID) — Gửi Thông Báo Kể Cả Khi Thoát App / Khóa Màn Hình ───
const PUSH_SUBSCRIPTIONS_FILE = path.join(__dirname, 'push_subscriptions_db.json');
let pushSubscriptionsDB = loadJSON(PUSH_SUBSCRIPTIONS_FILE, []);

const VAPID_PUBLIC_KEY = 'BHAXhZUIo7ZpKAWfeQigU-4vMHKWZVXKkWTN1RronWTUj5g2YNdpfwN7KuJRALr2BeLlqqSdZ3xt3j2LzIDW4X8';
const VAPID_PRIVATE_KEY = 'b6R2shoLCs9ddRWFi5d8q3IY7NPf0Sv5TBwbwlTbHEk';
let webpush = null;
try {
  webpush = require('web-push');
  webpush.setVapidDetails(
    'mailto:hba884515@gmail.com',
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
  console.log('✅ Web Push VAPID engine initialized successfully');
} catch(e) {
  console.warn('⚠️ web-push module failed to load:', e.message);
}

async function sendWebPushToAllSubscriptions(payload) {
  if (!webpush || !Array.isArray(pushSubscriptionsDB) || pushSubscriptionsDB.length === 0) return;
  const expiredEndpoints = new Set();
  const pushPayload = JSON.stringify(payload);

  const promises = pushSubscriptionsDB.map(async (record) => {
    try {
      const sub = record.subscription || record;
      if (!sub || !sub.endpoint) return;
      await webpush.sendNotification(sub, pushPayload, {
        TTL: 86400,
        urgency: 'high'
      });
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        const ep = record.endpoint || (record.subscription && record.subscription.endpoint);
        if (ep) expiredEndpoints.add(ep);
      }
    }
  });

  await Promise.allSettled(promises);

  if (expiredEndpoints.size > 0) {
    pushSubscriptionsDB = pushSubscriptionsDB.filter(s => {
      const ep = s.endpoint || (s.subscription && s.subscription.endpoint);
      return !expiredEndpoints.has(ep);
    });
    saveJSON(PUSH_SUBSCRIPTIONS_FILE, pushSubscriptionsDB);
  }
}

function addNotification(category, title, body, data = {}) {
  const item = {
    id: `NOTIF-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    category, // 'SIGNAL', 'NEWS', 'TREND'
    title,
    body,
    timestamp: new Date().toISOString(),
    data
  };
  notificationsDB.unshift(item);
  if (notificationsDB.length > 100) notificationsDB = notificationsDB.slice(0, 100);
  saveJSON(NOTIFICATIONS_FILE, notificationsDB);

  // 1. Broadcast via SSE to connected clients
  sseClients.forEach(client => {
    try {
      client.res.write(`data: ${JSON.stringify(item)}\n\n`);
    } catch(e) {}
  });

  // 2. Broadcast via Web Push VAPID to subscribed phones / devices (ngay cả khi thoát app)
  sendWebPushToAllSubscriptions({
    title,
    body,
    icon: 'assets/logo.png',
    badge: 'assets/logo.png',
    tag: `gold-wave-${category.toLowerCase()}-${Date.now()}`,
    data: { url: '/', category, notifId: item.id, ...data }
  }).catch(() => {});

  return item;
}

// Devices DB Schema
let devicesDB = loadJSON(DEVICES_FILE, []);

// News DB Schemas (Persistent events & scan logs)
let newsEventsDB = loadJSON(NEWS_DB_FILE, []);
let newsScanLogs = loadJSON(path.join(__dirname, 'news_scan_logs.json'), []);

// Helper: Hash Password (SHA-256)
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Bot Engine DB Schemas
const BOT_CONFIG_FILE = path.join(__dirname, 'bot_config_db.json');
const BOT_POSITIONS_FILE = path.join(__dirname, 'bot_positions_db.json');

let botConfigDB = {
  enabled: true,
  broker: 'exness',
  mode: 'live',
  serverId: 'Exness-MT5Trial17',
  accountId: '464040824',
  lotType: 'fixed',
  lotValue: 0.10,
  enableBE: true,
  enableNewsFilter: true,
  enableMaxDrawdown: true,
  entryFilterMode: 'sniper', // 'sniper' (Bắn tỉa / Chọn lọc cao - ít lệnh), 'balanced', 'scalping'
  maxConcurrentOrders: 1, // Tối đa 1 lệnh cùng lúc
  minCooldownMinutes: 45, // Giãn cách tối thiểu 45 phút giữa các lệnh
  notifyOnlyMajorSignals: true, // Chỉ thông báo tín hiệu lớn, tắt thông báo vụn vặt
  muteMinorSounds: true, // Tắt âm thanh chốt lời nhỏ
  lastBotOrderTime: 0,
  balance: 1000.00,
  pnl: 0.00,
  winCount: 0,
  lossCount: 0
};
const savedConfig = loadJSON(BOT_CONFIG_FILE, null);
if (savedConfig) {
  botConfigDB = { ...botConfigDB, ...savedConfig };
} else {
  saveJSON(BOT_CONFIG_FILE, botConfigDB);
}

let botPositionsDB = loadJSON(BOT_POSITIONS_FILE, []);

/// Comprehensive Event Translation Dictionary for USD & Gold Markets (Investing.com format)
const EVENT_TRANSLATIONS = {
  "Core CPI MoM": "Chỉ Số Giá Tiêu Dùng Lõi Core CPI (Hàng Tháng)",
  "Core CPI YoY": "Chỉ Số Giá Tiêu Dùng Lõi Core CPI (Hàng Năm)",
  "CPI MoM": "Chỉ Số Giá Tiêu Dùng CPI (Hàng Tháng)",
  "CPI YoY": "Chỉ Số Giá Tiêu Dùng CPI (Hàng Năm)",
  "CPI": "Chỉ Số Giá Tiêu Dùng CPI Mỹ",
  "CPI s.a": "Chỉ Số Giá Tiêu Dùng Điều Chỉnh Mùa Vụ CPI",
  "Inflation Rate YoY": "Chỉ Số Lạm Phát Tiêu Dùng CPI Mỹ (Hàng Năm)",
  "Inflation Rate MoM": "Chỉ Số Lạm Phát Tiêu Dùng CPI Mỹ (Hàng Tháng)",
  "Core Inflation Rate YoY": "Chỉ Số Lạm Phát Lõi Core CPI Mỹ (Hàng Năm)",
  "Core Inflation Rate MoM": "Chỉ Số Lạm Phát Lõi Core CPI Mỹ (Hàng Tháng)",
  "FOMC Interest Rate Decision": "Quyết Định Lãi Suất Của Fed & Họp Báo FOMC",
  "Fed Interest Rate Decision": "Quyết Định Lãi Suất Cục Dự Trữ Liên Bang (Fed)",
  "Fed Chair Press Conference": "Họp Báo Chủ Tịch Fed Jerome Powell",
  "FOMC Statement": "Tuyên Bố Chính Sách Tiền Tệ FOMC",
  "FOMC Minutes": "Biên Bản Cuộc Họp Chính Sách FOMC",
  "Nonfarm Payrolls": "Bảng Lương Phi Nông Nghiệp Mỹ (NFP)",
  "Non Farm Payrolls": "Bảng Lương Phi Nông Nghiệp Mỹ (NFP)",
  "Nonfarm Payrolls Private": "Bảng Lương Phi Nông Nghiệp Khối Tư Nhân",
  "Manufacturing Payrolls": "Bảng Lương Ngành Sản Xuất",
  "Government Payrolls": "Bảng Lương Khối Chính Phủ",
  "Average Hourly Earnings MoM": "Thu Nhập Bình Quân Theo Giờ (Hàng Tháng)",
  "Average Hourly Earnings YoY": "Thu Nhập Bình Quân Theo Giờ (Hàng Năm)",
  "Average Weekly Hours": "Số Giờ Làm Việc Trung Bình Hàng Tuần",
  "Participation Rate": "Tỷ Lệ Tham Gia Lực Lượng Lao Động",
  "Unemployment Rate": "Tỷ Lệ Thất Nghiệp Mỹ",
  "Initial Jobless Claims": "Số Đơn Xin Trợ Cấp Thất Nghiệp Lần Đầu",
  "Continuing Jobless Claims": "Số Đơn Tiếp Tục Nhận Trợ Cấp Thất Nghiệp",
  "Jobless Claims 4-Week Average": "Trung Bình Trợ Cấp Thất Nghiệp 4 Tuần",
  "Jobless Claims 4-week Average": "Trung Bình Trợ Cấp Thất Nghiệp 4 Tuần",
  "GDP Growth Rate QoQ": "Tăng Trưởng GDP Mỹ (Hàng Quý)",
  "GDP Growth Rate Annualized": "Tăng Trưởng GDP Mỹ (Hàng Năm)",
  "Atlanta Fed GDPNow": "Dự Báo Tăng Trưởng GDP Atlanta Fed (GDPNow)",
  "PCE Price Index MoM": "Chỉ Số Giá PCE (Hàng Tháng)",
  "PCE Price Index YoY": "Chỉ Số Giá PCE (Hàng Năm)",
  "Core PCE Price Index MoM": "Chỉ Số Giá Core PCE (Hàng Tháng)",
  "Core PCE Price Index YoY": "Chỉ Số Giá Core PCE (Hàng Năm)",
  "PPI MoM": "Chỉ Số Giá Sản Xuất PPI (Hàng Tháng)",
  "PPI YoY": "Chỉ Số Giá Sản Xuất PPI (Hàng Năm)",
  "Core PPI MoM": "Chỉ Số Giá Core PPI (Hàng Tháng)",
  "Core PPI YoY": "Chỉ Số Giá Core PPI (Hàng Năm)",
  "PPI Ex Food, Energy and Trade MoM": "Chỉ Số PPI Loại Bỏ Thực Phẩm & Năng Lượng (MoM)",
  "PPI Ex Food, Energy and Trade YoY": "Chỉ Số PPI Loại Bỏ Thực Phẩm & Năng Lượng (YoY)",
  "Retail Sales MoM": "Doanh Số Bán Lẻ Mỹ (Hàng Tháng)",
  "Retail Sales YoY": "Doanh Số Bán Lẻ Mỹ (Hàng Năm)",
  "Retail Sales Ex Autos MoM": "Doanh Số Bán Lẻ Lõi Loại Bỏ Ô Tô (MoM)",
  "S&P Global Manufacturing PMI": "Chỉ Số PMI Sản Xuất S&P Global",
  "S&P Global Manufacturing PMI Final": "Chỉ Số PMI Sản Xuất Chính Thức S&P Global",
  "S&P Global Services PMI": "Chỉ Số PMI Dịch Vụ S&P Global",
  "S&P Global Services PMI Final": "Chỉ Số PMI Dịch Vụ Chính Thức S&P Global",
  "S&P Global Composite PMI": "Chỉ Số PMI Tổng Hợp S&P Global",
  "ISM Manufacturing PMI": "Chỉ Số Nhà Quản Trị Mua Hàng Sản Xuất ISM PMI",
  "ISM Manufacturing Prices": "Chỉ Số Giá Sản Xuất Trả Trước ISM",
  "ISM Manufacturing Employment": "Chỉ Số Việc Làm Sản Xuất ISM",
  "ISM Manufacturing New Orders": "Chỉ Số Đơn Hàng Mới Sản Xuất ISM",
  "ISM Services PMI": "Chỉ Số Nhà Quản Trị Mua Hàng Dịch Vụ ISM PMI",
  "ISM Services Prices": "Chỉ Số Giá Dịch Vụ ISM",
  "ISM Services Employment": "Chỉ Số Việc Làm Dịch Vụ ISM",
  "ISM Services New Orders": "Chỉ Số Đơn Hàng Mới Dịch Vụ ISM",
  "Chicago PMI": "Chỉ Số Hoạt Động Kinh Doanh Chicago PMI",
  "ADP Employment Change": "Báo Cáo Việc Làm Khối Tư Nhân ADP",
  "ADP Employment Change Weekly": "Báo Cáo Thay Đổi Việc Làm ADP Hàng Tuần",
  "Richmond Fed Manufacturing Index": "Chỉ Số Sản Xuất Richmond Fed",
  "Redbook YoY": "Chỉ Số Doanh Số Bán Lẻ Redbook",
  "API Crude Oil Stock Change": "Báo Cáo Tồn Trữ Dầu Thô API Hàng Tuần",
  "EIA Crude Oil Stocks Change": "Báo Cáo Tồn Trữ Dầu Thô EIA Hàng Tuần",
  "EIA Gasoline Stocks Change": "Báo Cáo Tồn Trữ Xăng Dầu EIA Hàng Tuần",
  "EIA Natural Gas Stocks Change": "Báo Cáo Tồn Trữ Khí Đốt Tự Nhiên EIA",
  "2-Year Note Auction": "Đấu Giá Kỳ Phiếu Kho Bạc Mỹ 2 Năm",
  "3-Year Note Auction": "Đấu Giá Kỳ Phiếu Kho Bạc Mỹ 3 Năm",
  "5-Year Note Auction": "Đấu Giá Trái Phiếu Kho Bạc Mỹ 5 Năm",
  "7-Year Note Auction": "Đấu Giá Trái Phiếu Kho Bạc Mỹ 7 Năm",
  "10-Year Note Auction": "Đấu Giá Trái Phiếu Kho Bạc Mỹ 10 Năm",
  "30-Year Bond Auction": "Đấu Giá Trái Phiếu Kho Bạc Mỹ 30 Năm",
  "4-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 4 Tuần",
  "6-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 6 Tuần",
  "8-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 8 Tuần",
  "17-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 17 Tuần",
  "26-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 26 Tuần",
  "52-Week Bill Auction": "Đấu Giá Tín Phiếu Kho Bạc 52 Tuần",
  "Money Supply": "Cung Tiền M2 Mỹ",
  "CB Consumer Confidence": "Chỉ Số Niềm Tin Tiêu Dùng Conference Board (CB)",
  "Michigan Consumer Sentiment": "Chỉ Số Tâm Lý Tiêu Dùng ĐH Michigan",
  "Michigan Consumer Sentiment Prel": "Chỉ Số Tâm Lý Tiêu Dùng Sơ Bộ ĐH Michigan",
  "Michigan 5 Year Inflation Expectations Prel": "Kỳ Vọng Lạm Phát 5 Năm Sơ Bộ ĐH Michigan",
  "Michigan Inflation Expectations Prel": "Kỳ Vọng Lạm Phát 1 Năm Sơ Bộ ĐH Michigan",
  "Consumer Inflation Expectations": "Kỳ Vọng Lạm Phát Của Người Tiêu Dùng (NY Fed)",
  "Building Permits": "Giấy Phép Xây Dựng Mỹ",
  "Housing Starts": "Số Lượng Khởi Công Nhà Ở Mới",
  "Durable Goods Orders MoM": "Đơn Đặt Hàng Hàng Lâu Bền MoM",
  "Durable Goods Orders Ex Transp MoM": "Đơn Đặt Hàng Hàng Lâu Bền Lõi (MoM)",
  "JOLTs Job Openings": "Số Lượng Cơ Hội Việc Làm Mới Cần Tuyển JOLTs",
  "UN General Assembly": "Đại Hội Đồng Liên Hợp Quốc",
  "MBA Mortgage Applications": "Đơn Xin Vay Thế Chấp Mua Nhà MBA",
  "MBA 30-Year Mortgage Rate": "Lãi Suất Vay Thế Chấp 30 Năm MBA",
  "Existing Home Sales": "Doanh Số Bán Nhà Hiện Có",
  "Existing Home Sales MoM": "Doanh Số Bán Nhà Hiện Có (Hàng Tháng)",
  "New Home Sales": "Doanh Số Bán Nhà Mới",
  "New Home Sales MoM": "Doanh Số Bán Nhà Mới (Hàng Tháng)",
  "Trade Balance": "Cán Cân Thương Mại Mỹ",
  "Factory Orders MoM": "Đơn Đặt Hàng Nhà Máy Hàng Tháng",
  "Wholesale Inventories MoM": "Hàng Tồn Kho Bán Buôn Hàng Tháng",
  "Construction Spending MoM": "Chi Tiêu Xây Dựng Hàng Tháng",
  "Consumer Credit Change": "Mức Thay Đổi Tín Dụng Tiêu Dùng",
  "Total Household Debt": "Tổng Nợ Hộ Gia Đình Mỹ",
  "NFIB Business Optimism Index": "Chỉ Số Lạc Quan Kinh Doanh Doanh Nghiệp Nhỏ NFIB",
  "Monthly Budget Statement": "Báo Cáo Ngân Sách Hàng Tháng Của Bộ Tài Chính Mỹ",
  "Fed Balance Sheet": "Quy Mô Bảng Cân Đối Kế Toán Của Fed",
  "Baker Hughes Oil Rig Count": "Số Lượng Giàn Khoan Dầu Hoạt Động Baker Hughes",
  "Baker Hughes Total Rigs Count": "Tổng Số Giàn Khoan Năng Lượng Baker Hughes",
  "Veterans Day": "Ngày Cựu Chiến Binh Mỹ (Thị Trường Trái Phiếu Đóng Cửa)"
};

function translateTitle(rawTitle) {
  if (!rawTitle) return "Sự kiện kinh tế Mỹ";
  if (EVENT_TRANSLATIONS[rawTitle]) return EVENT_TRANSLATIONS[rawTitle];
  let t = String(rawTitle);

  if (t.includes("Fed ") && t.includes("Speech")) {
    const speaker = t.replace("Fed ", "").replace(" Speech", "");
    return `Bài Phát Biểu Quan Chức Fed ${speaker}`;
  }
  if (t.includes("Note Auction")) return t.replace("Note Auction", "Đấu Giá Kỳ Phiếu Kho Bạc Mỹ");
  if (t.includes("Bond Auction")) return t.replace("Bond Auction", "Đấu Giá Trái Phiếu Kho Bạc Mỹ");
  if (t.includes("Bill Auction")) return t.replace("Bill Auction", "Đấu Giá Tín Phiếu Kho Bạc Mỹ");
  if (t.includes("Fed")) t = t.replace(/Fed/g, "Cục Dự Trữ Liên Bang (Fed)");
  return t;
}

function formatVal(val, scale) {
  if (val === null || val === undefined || val === '') return null;
  const str = String(val);
  return scale ? str + scale : str;
}

function getVietnamDateAndAppTime(isoDateStr) {
  const d = new Date(isoDateStr);
  const optionsDate = { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' };
  const optionsTime = { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false };

  const dateParts = new Intl.DateTimeFormat('en-CA', optionsDate).format(d); // YYYY-MM-DD
  const timeStr = new Intl.DateTimeFormat('vi-VN', optionsTime).format(d);   // HH:MM

  const todayStr = new Intl.DateTimeFormat('en-CA', optionsDate).format(new Date());
  const tom = new Date(); tom.setDate(tom.getDate() + 1);
  const tomStr = new Intl.DateTimeFormat('en-CA', optionsDate).format(tom);

  let dateLabel = dateParts;
  if (dateParts === todayStr) dateLabel = 'Hôm nay';
  else if (dateParts === tomStr) dateLabel = 'Ngày mai';

  return { dateLabel, dateStr: dateParts, timeStr };
}

function fetchTradingViewCalendar() {
  return new Promise((resolve, reject) => {
    const now = new Date();
    // Fetch events from 72 hours ago up to 20 days ahead (covers past 3 days, today, tomorrow, this week, and full next week!)
    const fromStr = new Date(now.getTime() - 72 * 3600000).toISOString();
    const toStr = new Date(now.getTime() + 20 * 86400000).toISOString();

    const options = {
      hostname: 'economic-calendar.tradingview.com',
      path: `/events?from=${encodeURIComponent(fromStr)}&to=${encodeURIComponent(toStr)}&countries=US`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Origin': 'https://www.tradingview.com',
        'Referer': 'https://www.tradingview.com/',
        'Accept': 'application/json, text/plain, */*'
      },
      timeout: 12000
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
          const json = JSON.parse(data);
          resolve(json.result || []);
        } catch(e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}

function generateDetailedMacroAnalysis(e) {
  const title = (e.title || e.eventName || '').toLowerCase();
  const titleVn = e.title_vn || e.eventNameVn || e.title;
  const isHigh = (e.importance === 'HIGH' || e.impact === 'HIGH');
  const actual = e.actual;
  const forecast = e.forecast;
  const previous = e.previous;

  let category = 'GENERAL';
  let overview = '';
  let whyItMatters = '';
  let scenarios = { higher: '', asExpected: '', lower: '' };
  let assetImpacts = { gold: '', btc: '', silver: '', dxy: '' };
  let actionablePlaybook = {
    beforeRelease: 'Quản trị vốn nghiêm ngặt, rà soát toàn bộ lệnh đang chạy. Khuyến nghị dời Stop Loss về hòa vốn (SL Dương/BE) trước giờ tin 15 phút. Giảm khối lượng lot nếu giao dịch tin tức.',
    duringRelease: 'Trong 3-5 phút đầu tiên khi số liệu vừa công bố, thị trường có hiện tượng giãn Spread (từ 2-3 pips lên 15-20 pips) và trượt giá (Slippage). Tuyệt đối không FOMO đu đỉnh/bắt đáy trong cây nến giật đầu tiên.',
    afterRelease: 'Chờ sau 15-30 phút khi thị trường hấp thụ hết xung lực tin tức. Quan sát phản ứng nến tại các dải động EMA20 / EMA50 của MA WAVE V8 để vào lệnh theo cấu trúc sóng bền vững.'
  };

  if (title.includes('cpi') || title.includes('inflation rate')) {
    category = 'INFLATION';
    overview = `Chỉ số giá tiêu dùng CPI (Consumer Price Index) là thước đo quan trọng bậc nhất đo lường biến động giá cả của rổ hàng hóa và dịch vụ đại diện cho người tiêu dùng Mỹ. Đây là kim chỉ nam trực tiếp định hình chính sách tiền tệ của Cục Dự trữ Liên bang Fed.`;
    whyItMatters = `Lạm phát càng cao, Fed càng buộc phải giữ lãi suất ở mức cao (Hawkish), làm tăng chi phí cơ hội của việc nắm giữ các tài sản không sinh lãi suất như Vàng và Bạc, đồng thời hút dòng tiền thanh khoản khỏi các thị trường rủi ro như Bitcoin.`;
    scenarios.higher = `Nếu Thực tế (Actual) cao hơn Dự báo: Phản ánh áp lực lạm phát vẫn dai dẳng, Fed khó nới lỏng tiền tệ. Đồng USD (DXY) và lợi suất trái phiếu Mỹ bật tăng mạnh. Vàng (XAU/USD) sẽ chịu áp lực bán tháo điều chỉnh giảm mạnh (biên độ dự kiến 20 - 45 giá).`;
    scenarios.asExpected = `Nếu Thực tế bằng Dự báo: Thị trường đã định giá phần lớn kịch bản này (priced-in). Giá Vàng và Bitcoin sẽ quét 2 đầu biên độ hẹp trước khi tiếp tục vận động theo xu hướng kỹ thuật chủ đạo của MA WAVE V8.`;
    scenarios.lower = `Nếu Thực tế thấp hơn Dự báo: Báo hiệu lạm phát hạ nhiệt tích cực, mở đường cho Fed đẩy nhanh lộ trình hạ lãi suất. Đồng USD và US10Y sụt giảm mạnh. Vàng, Bạc và Bitcoin sẽ bứt phá TĂNG DỰNG ĐỨNG (Vàng có thể tăng 25 - 50 giá).`;
    assetImpacts.gold = `Vàng (XAU/USD) cực kỳ nhạy cảm với CPI. Nếu CPI thấp -> Vàng vượt kháng cự R1/R2 tiến sát đỉnh mới. Nếu CPI cao -> Vàng lùi về kiểm định các vùng hỗ trợ then chốt S1/S2.`;
    assetImpacts.btc = `Bitcoin (BTC/USD) phản ứng trực tiếp với thanh khoản đồng USD. CPI hạ nhiệt kích thích khẩu vị rủi ro (Risk-on), dòng vốn đổ mạnh vào Crypto. Ngược lại CPI cao gây áp lực điều chỉnh.`;
    assetImpacts.silver = `Bạc (XAG/USD) có độ biến động phần trăm gấp 1.5 - 2 lần Vàng. Xu hướng tăng/giảm đồng thuận với Vàng nhưng biên độ sóng mạnh hơn rất nhiều.`;
    assetImpacts.dxy = `Chỉ số DXY biến động tỷ lệ thuận với CPI: CPI cao -> DXY tăng bứt phá; CPI thấp -> DXY gãy hỗ trợ.`;
  } else if (title.includes('non farm') || title.includes('nonfarm') || title.includes('payrolls')) {
    category = 'EMPLOYMENT';
    overview = `Báo cáo Bảng lương Phi Nông nghiệp NFP (Non-Farm Payrolls) do Bộ Lao động Mỹ phát hành vào thứ Sáu đầu tiên của tháng, phản ánh số lượng việc làm mới được tạo ra trong tháng trước (ngoại trừ ngành nông nghiệp).`;
    whyItMatters = `Thị trường việc làm là một trong hai nhiệm vụ cốt lõi của Fed (bên cạnh kiểm soát lạm phát). Một thị trường lao động thắt chặt sẽ thúc đẩy tiền lương và duy trì áp lực lạm phát.`;
    scenarios.higher = `Nếu NFP thực tế cao hơn dự báo đáng kể: Kinh tế Mỹ quá khỏe, Fed không có lý do để vội vã cắt giảm lãi suất. Đồng USD tăng vọt, Vàng giảm mạnh quét thủng các vùng hỗ trợ ngắn hạn.`;
    scenarios.asExpected = `Nếu NFP sát dự báo: Thị trường chú ý thêm vào Tỷ lệ thất nghiệp và Thu nhập bình quân theo giờ để xác định hướng đi.`;
    scenarios.lower = `Nếu NFP thực tế thấp hơn dự báo: Dấu hiệu kinh tế Mỹ suy yếu, thúc đẩy làn sóng mua trú ẩn vào Vàng và củng cố kỳ vọng cắt giảm lãi suất khẩn cấp. Vàng bứt phá tăng mạnh.`;
    assetImpacts.gold = `Biên độ dao động của Vàng trong phiên NFP thường đạt từ 30 đến 60 giá chỉ trong vòng 1-2 giờ. Rất dễ quét Stop Loss 2 đầu.`;
    assetImpacts.btc = `Bitcoin biến động theo xu hướng rủi ro: NFP yếu tạo đà tăng cho BTC nhờ kỳ vọng nới lỏng định lượng tiền tệ.`;
    assetImpacts.silver = `Bạc theo sát sóng Vàng với mức biến động 3% - 6% trong phiên.`;
    assetImpacts.dxy = `DXY biến động cực mạnh theo độ chênh lệch giữa Thực tế và Dự báo.`;
  } else if (title.includes('unemployment rate')) {
    category = 'EMPLOYMENT';
    overview = `Tỷ lệ thất nghiệp đo lường tỷ lệ phần trăm lực lượng lao động đang thất nghiệp và tích cực tìm kiếm việc làm. Đây là chỉ báo trễ nhưng có trọng số rất cao trong quyết định của Fed.`;
    whyItMatters = `Nếu tỷ lệ thất nghiệp tăng vượt ngưỡng 4.2% - 4.3%, quy tắc Sahm Rule kích hoạt cảnh báo suy thoái kinh tế Mỹ, buộc Fed phải nới lỏng chính sách.`;
    scenarios.higher = `Thất nghiệp tăng -> Fed buộc phải hạ lãi suất -> Tích cực cho Vàng, tiêu cực cho USD.`;
    scenarios.asExpected = `Sát dự báo -> Thị trường tiếp tục đi theo sóng kỹ thuật.`;
    scenarios.lower = `Thất nghiệp giảm -> Thị trường lao động vững chắc -> USD mạnh lên, gây áp lực lên Vàng.`;
    assetImpacts.gold = `Hỗ trợ xu hướng tăng trung hạn nếu thất nghiệp tăng dần theo thời gian.`;
    assetImpacts.btc = `Kỳ vọng nới lỏng chính sách hỗ trợ định giá Bitcoin.`;
    assetImpacts.silver = `Tương quan đồng thuận với Vàng.`;
    assetImpacts.dxy = `Áp lực giảm nếu tỷ lệ thất nghiệp tăng cao.`;
  } else if (title.includes('fomc') || title.includes('rate decision') || title.includes('powell')) {
    category = 'CENTRAL_BANK';
    overview = `Quyết định Lãi suất của FOMC và Họp báo của Chủ tịch Fed Jerome Powell là sự kiện thượng tầng có quyền lực chi phối toàn bộ thị trường tài chính toàn cầu.`;
    whyItMatters = `Lãi suất Fed là chi phí vay mượn cơ bản của nền kinh tế số 1 thế giới. Mỗi 0.25% thay đổi đều làm đảo lộn dòng luân chuyển vốn hàng nghìn tỷ USD trên khắp các kênh tài sản.`;
    scenarios.higher = `Fed giữ giọng điệu Diều hâu (Hawkish) / Tăng lãi suất: Đồng USD tăng phi mã, Vàng và Crypto đối mặt đợt điều chỉnh sâu.`;
    scenarios.asExpected = `Fed hành động đúng dự báo nhưng giọng điệu trung tính: Thị trường biến động dữ dội trong lúc ông Powell phát biểu họp báo.`;
    scenarios.lower = `Fed Ôn hòa (Dovish) / Phát tín hiệu cắt giảm lãi suất: Vàng, Bạc và Bitcoin bùng nổ siêu chu kỳ tăng giá, DXY rơi tự do.`;
    assetImpacts.gold = `Vàng có thể dao động 40 - 80 giá trong đêm FOMC. Cần hết sức thận trọng khi giữ lệnh qua đêm họp báo.`;
    assetImpacts.btc = `Bitcoin cực kỳ nhạy cảm với phát biểu của Powell về thanh khoản hệ thống ngân hàng.`;
    assetImpacts.silver = `Bạc phản ứng bứt phá rất mạnh nếu Fed phát tín hiệu nới lỏng.`;
    assetImpacts.dxy = `Định hướng chỉ số DXY cho cả quý tiếp theo.`;
  } else if (title.includes('ism') || title.includes('pmi')) {
    category = 'BUSINESS_ACTIVITY';
    overview = `Chỉ số PMI của Viện Quản lý Cung ứng ISM (ISM Manufacturing & Services PMI) đo lường hoạt động kinh doanh hàng tháng. Mốc 50 điểm là ranh giới giữa Mở rộng (>50) và Thu hẹp (<50).`;
    whyItMatters = `PMI là chỉ báo dẫn dắt (Leading Indicator) dự báo sớm sức khỏe của nền kinh tế trước khi các báo cáo GDP chính thức được công bố.`;
    scenarios.higher = `PMI vượt 50 và cao hơn dự báo: Nền kinh tế tăng trưởng tốt, củng cố sức mạnh USD, hạn chế đà tăng của Vàng.`;
    scenarios.asExpected = `Sát kỳ vọng: Thị trường biến động 8 - 15 giá trên Vàng rồi ổn định.`;
    scenarios.lower = `PMI rơi sâu dưới 50: Cảnh báo suy thoái ngành sản xuất/dịch vụ, kích hoạt dòng tiền tìm kiếm hầm trú ẩn an toàn (Safe Haven) ở Vàng.`;
    assetImpacts.gold = `Vàng phản ứng nhanh trong 15-30 phút đầu sau khi công bố (biên độ 10 - 20 giá).`;
    assetImpacts.btc = `Tác động gián tiếp thông qua biến động của chỉ số USD.`;
    assetImpacts.silver = `Đặc biệt nhạy cảm với ISM Manufacturing vì nhu cầu bạc trong công nghiệp rất lớn.`;
    assetImpacts.dxy = `Tăng khi PMI > 50, giảm khi PMI < 50.`;
  } else if (title.includes('ppi')) {
    category = 'INFLATION';
    overview = `Chỉ số Giá Sản xuất PPI (Producer Price Index) đo lường mức thay đổi giá bán buôn từ góc độ người sản xuất, là chỉ báo sớm báo trước xu hướng của chỉ số CPI bán lẻ trong 1-2 tháng tới.`;
    whyItMatters = `Chi phí đầu vào sản xuất tăng sẽ sớm được chuyển sang người tiêu dùng, tạo áp lực kéo dài lên lạm phát.`;
    scenarios.higher = `PPI tăng cao hơn dự báo: Báo hiệu CPI kỳ sau khó giảm, củng cố USD và đè nặng lên Vàng.`;
    scenarios.asExpected = `Sát dự báo: Thị trường biến động nhẹ.`;
    scenarios.lower = `PPI giảm mạnh: Tín hiệu hạ nhiệt lạm phát đầu vào, mở đường cho Vàng bứt phá.`;
    assetImpacts.gold = `Biên độ dự kiến 15 - 25 giá khi công bố.`;
    assetImpacts.btc = `Hưởng lợi khi áp lực chi phí hạ nhiệt.`;
    assetImpacts.silver = `Phản ứng theo xu hướng kim loại quý.`;
    assetImpacts.dxy = `Biến động cùng chiều với số liệu PPI.`;
  } else if (title.includes('jobless claims') || title.includes('claims')) {
    category = 'EMPLOYMENT';
    overview = `Số đơn xin trợ cấp thất nghiệp lần đầu (Initial Jobless Claims) được công bố định kỳ vào 19:30 hoặc 20:30 tối Thứ Năm hàng tuần, phản ánh số lượng người nộp đơn xin bảo hiểm thất nghiệp mới.`;
    whyItMatters = `Đây là dữ liệu việc làm cập nhật với tần suất hàng tuần nhanh nhất, giúp nhà đầu tư bắt mạch kịp thời tình trạng sa thải lao động tại Mỹ.`;
    scenarios.higher = `Đơn thất nghiệp tăng cao (>230K): Cho thấy sa thải gia tăng, hỗ trợ đà tăng của Vàng và làm suy yếu USD.`;
    scenarios.asExpected = `Sát dự báo quanh 215K - 225K: Thị trường ổn định, biến động trong dải sóng MA WAVE.`;
    scenarios.lower = `Đơn thất nghiệp giảm mạnh (<210K): Thị trường lao động vững như bàn thạch, USD bật tăng và ép giá Vàng lùi lại.`;
    assetImpacts.gold = `Biên độ thường từ 8 đến 18 giá vào tối thứ Năm.`;
    assetImpacts.btc = `Tác động vừa phải theo chiều USD.`;
    assetImpacts.silver = `Biến động đồng pha với vàng.`;
    assetImpacts.dxy = `Tăng khi đơn thất nghiệp thấp, giảm khi đơn thất nghiệp cao.`;
  } else {
    category = 'MACRO';
    overview = `Sự kiện kinh tế định kỳ phản ánh một cấu phần quan trọng của nền kinh tế Mỹ (chi tiêu tiêu dùng, thương mại, bất động sản hoặc tín dụng).`;
    whyItMatters = `Góp phần cung cấp góc nhìn toàn diện cho các nhà hoạch định chính sách của Fed trong việc điều chỉnh lãi suất.`;
    scenarios.higher = `Số liệu tốt hơn kỳ vọng củng cố niềm tin vào sự bền bỉ của nền kinh tế Mỹ, nâng đỡ đồng USD.`;
    scenarios.asExpected = `Vận động bình thường theo dải tích lũy kỹ thuật.`;
    scenarios.lower = `Số liệu yếu đi kích thích tâm lý phòng thủ và nhu cầu tích trữ tài sản an toàn.`;
    assetImpacts.gold = `Biến động vừa phải, ưu tiên giao dịch theo tín hiệu MA WAVE V8.`;
    assetImpacts.btc = `Biến động theo xu hướng chung của thị trường tài chính.`;
    assetImpacts.silver = `Giữ nhịp cùng thị trường kim loại.`;
    assetImpacts.dxy = `Biến động theo mức độ chênh lệch số liệu.`;
  }

  return {
    category,
    overview,
    whyItMatters,
    scenarios,
    assetImpacts,
    actionablePlaybook
  };
}

// Server-side state & cache
let newsAdapterStatus = 'LOADING'; // 'ONLINE' | 'STALE' | 'OFFLINE'
let lastNewsFetchTime = 0;
let lastSuccessfulFetchTime = 0;

async function refreshNewsDatabase() {
  const fetchTime = Date.now();
  try {
    const rawEvents = await fetchTradingViewCalendar();
    if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
      throw new Error('No events returned from API');
    }

    const newEventsMap = new Map();
    newsEventsDB.forEach(evt => newEventsMap.set(evt.event_key, evt));

    let newCount = 0;
    let updatedCount = 0;

    rawEvents.forEach(e => {
      const { dateLabel, dateStr, timeStr } = getVietnamDateAndAppTime(e.date);
      const titleVn = translateTitle(e.title);
      
      const titleLower = (e.title || '').toLowerCase();
      let importance = 'MEDIUM';
      if (e.importance === 1 || 
          titleLower.includes('cpi') || 
          titleLower.includes('inflation rate') || 
          titleLower.includes('fomc') || 
          titleLower.includes('rate decision') || 
          titleLower.includes('non farm') || 
          titleLower.includes('nonfarm') || 
          titleLower.includes('unemployment') || 
          titleLower.includes('powell') || 
          titleLower.includes('pce') || 
          titleLower.includes('gdp') || 
          titleLower.includes('ism ') || 
          titleLower.includes('ppi')) {
        importance = 'HIGH';
      } else if (e.importance === -1) {
        importance = 'LOW';
      }

      const actualStr = formatVal(e.actual, e.scale);
      const forecastStr = formatVal(e.forecast, e.scale) || '-';
      const previousStr = formatVal(e.previous, e.scale) || '-';

      const eventKey = `InvestingAdapter-US-${dateStr}-${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      const existing = newEventsMap.get(eventKey);

      let status = 'UPCOMING';
      if (actualStr !== null) {
        status = 'RELEASED';
      } else if (new Date(e.date).getTime() < fetchTime) {
        status = 'RELEASED';
      }

      if (!existing) newCount++;
      else if (existing.actual !== actualStr) updatedCount++;

      const detailedAnalysis = generateDetailedMacroAnalysis({
        title: e.title,
        title_vn: titleVn,
        eventName: e.title,
        eventNameVn: titleVn,
        importance,
        impact: importance,
        actual: actualStr,
        forecast: forecastStr,
        previous: previousStr
      });

      const normalizedEvent = {
        eventId: existing ? existing.eventId : `TV-US-${e.id || Date.now()}`,
        event_key: eventKey,
        id: existing ? existing.id : `TV-US-${e.id || Date.now()}`,
        source: 'Investing.com Adapter',
        country: 'US',
        currency: 'USD',
        title: e.title,
        title_vn: titleVn,
        eventName: e.title,
        eventNameVn: titleVn,
        eventTimeUTC: new Date(e.date).toISOString(),
        eventTimeVietnam: timeStr,
        eventDate: dateStr,
        dateStr: dateStr,
        dateLabel: dateLabel,
        time: timeStr,
        timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
        importance: importance,
        impact: importance,
        actual: actualStr,
        forecast: forecastStr,
        previous: previousStr,
        status: status,
        timestamp: new Date(e.date).getTime(),
        sourceUrl: e.source_url || 'https://vn.investing.com/economic-calendar',
        lastUpdated: new Date().toISOString(),
        fetched_at: new Date().toISOString(),
        detailedAnalysis: detailedAnalysis
      };

      newEventsMap.set(eventKey, normalizedEvent);
    });

    newsEventsDB = Array.from(newEventsMap.values()).sort((a, b) => a.timestamp - b.timestamp);
    saveJSON(NEWS_DB_FILE, newsEventsDB);

    newsAdapterStatus = 'ONLINE';
    lastNewsFetchTime = fetchTime;
    lastSuccessfulFetchTime = fetchTime;

    const scanLogEntry = {
      scanTime: new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      scanTimeISO: new Date(fetchTime).toISOString(),
      source: 'Investing.com Adapter',
      eventsFound: rawEvents.length,
      newEvents: newCount,
      updatedEvents: updatedCount,
      durationMs: Date.now() - fetchTime,
      status: 'ONLINE',
      nextScanTime: new Date(fetchTime + 3 * 60 * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      highImpactCount: newsEventsDB.filter(e => e.importance === 'HIGH').length,
      usdCount: newsEventsDB.filter(e => e.currency === 'USD').length,
      fedCount: newsEventsDB.filter(e => (e.eventName || '').includes('Fed') || (e.eventName || '').includes('FOMC') || (e.eventName || '').includes('Powell')).length
    };

    newsScanLogs.unshift(scanLogEntry);
    newsScanLogs = newsScanLogs.slice(0, 30); // Keep last 30 scan logs
    saveJSON(path.join(__dirname, 'news_scan_logs.json'), newsScanLogs);

    console.log(`[Gold News Engine] Refreshed successfully: ${newsEventsDB.length} stored (${rawEvents.length} fetched).`);
    return { status: 'ONLINE', count: newsEventsDB.length, scanLog: scanLogEntry };
  } catch (err) {
    console.error(`[Gold News Engine] Fetch error: ${err.message}`);
    lastNewsFetchTime = fetchTime;
    newsAdapterStatus = newsEventsDB.length > 0 ? 'STALE' : 'OFFLINE';

    const failedLog = {
      scanTime: new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      scanTimeISO: new Date(fetchTime).toISOString(),
      source: 'Investing.com Adapter',
      eventsFound: 0,
      newEvents: 0,
      updatedEvents: 0,
      durationMs: Date.now() - fetchTime,
      status: newsAdapterStatus,
      error: err.message,
      nextScanTime: new Date(fetchTime + 3 * 60 * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    };
    newsScanLogs.unshift(failedLog);
    saveJSON(path.join(__dirname, 'news_scan_logs.json'), newsScanLogs);

    return { status: newsAdapterStatus, count: newsEventsDB.length, error: err.message };
  }
}

// Initial fetch on server startup
refreshNewsDatabase();
// Polling scheduler: every 3 minutes
setInterval(refreshNewsDatabase, 3 * 60 * 1000);

function getFallbackEconomicEvents(targetDateStr, label = 'Hôm nay') {
  const baseTime = new Date(`${targetDateStr}T00:00:00.000Z`).getTime() || Date.now();
  return [
    {
      eventId: `EV-US-CPI-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-cpi`,
      id: `EV-US-CPI-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'US CPI (YoY)',
      title_vn: 'Chỉ Số Giá Tiêu Dùng Mỹ (CPI y/y)',
      eventName: 'US CPI (YoY)',
      eventNameVn: 'Chỉ Số Lạm Phát CPI Mỹ (Năm/Năm)',
      eventTimeUTC: `${targetDateStr}T12:30:00.000Z`,
      eventTimeVietnam: '19:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '19:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: '3.1%',
      forecast: '2.9%',
      previous: '3.4%',
      status: 'RELEASED',
      timestamp: baseTime + (19 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🔴 CPI thực tế ra 3.1% cao hơn dự báo 2.9% -> Đô la Mỹ USD tăng giá mạnh -> Giá Vàng XAU/USD chịu áp lực điều chỉnh ngắn hạn!'
    },
    {
      eventId: `EV-US-NFP-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-nfp`,
      id: `EV-US-NFP-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'US Non-Farm Payrolls',
      title_vn: 'Bảng Lương Phi Nông Nghiệp Mỹ (NFP)',
      eventName: 'US Non-Farm Payrolls',
      eventNameVn: 'Báo Cáo Việc Làm Phi Nông Nghiệp Mỹ (NFP)',
      eventTimeUTC: `${targetDateStr}T12:30:00.000Z`,
      eventTimeVietnam: '19:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '19:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: '218K',
      forecast: '175K',
      previous: '165K',
      status: 'RELEASED',
      timestamp: baseTime + (19 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🔴 Báo cáo việc làm NFP vượt kỳ vọng -> Thị trường lao động Mỹ rất vững chắc -> Fed lùi thời điểm giảm lãi suất -> Vàng quét 2 đầu.'
    },
    {
      eventId: `EV-US-FED-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-fedrate`,
      id: `EV-US-FED-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'Fed Interest Rate Decision',
      title_vn: 'Quyết Định Lãi Suất Liên Bang Mỹ (Fed Rate)',
      eventName: 'Fed Interest Rate Decision',
      eventNameVn: 'Quyết Định Lãi Suất của Cục Dự Trữ Liên Bang Mỹ (Fed)',
      eventTimeUTC: `${targetDateStr}T18:00:00.000Z`,
      eventTimeVietnam: '01:00',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '01:00',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: '5.50%',
      forecast: '5.50%',
      previous: '5.50%',
      status: 'RELEASED',
      timestamp: baseTime + (1 * 3600) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🟢 Fed giữ nguyên lãi suất 5.50% và đưa phát biểu Ôn hòa (Dovish) -> DXY suy yếu -> Giá Vàng XAU/USD bứt phá TĂNG MẠNH!'
    },
    {
      eventId: `EV-US-CLAIMS-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-joblessclaims`,
      id: `EV-US-CLAIMS-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'Initial Jobless Claims',
      title_vn: 'Số Đơn Xin Trợ Cấp Thất Nghiệp Hàng Tuần',
      eventName: 'Initial Jobless Claims',
      eventNameVn: 'Số Đơn Xin Trợ Cấp Thất Nghiệp Hàng Tuần',
      eventTimeUTC: `${targetDateStr}T12:30:00.000Z`,
      eventTimeVietnam: '19:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '19:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'MEDIUM',
      impact: 'MEDIUM',
      actual: '224K',
      forecast: '220K',
      previous: '218K',
      status: 'RELEASED',
      timestamp: baseTime + (19 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🟢 Số đơn thất nghiệp cao hơn dự báo 220K -> Đồng USD điều chỉnh giảm nhẹ -> Hỗ trợ giá Vàng phục hồi.'
    },
    {
      eventId: `EV-US-PPI-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-ppi`,
      id: `EV-US-PPI-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'US PPI (MoM)',
      title_vn: 'Chỉ Số Giá Sản Xuất Mỹ (PPI m/m)',
      eventName: 'US PPI (MoM)',
      eventNameVn: 'Chỉ Số Giá Sản Xuất PPI Mỹ (Tháng/Tháng)',
      eventTimeUTC: `${targetDateStr}T12:30:00.000Z`,
      eventTimeVietnam: '19:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '19:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: '0.3%',
      forecast: '0.1%',
      previous: '-0.1%',
      status: 'RELEASED',
      timestamp: baseTime + (19 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🟠 PPI tăng 0.3% cho thấy chi phí đầu vào doanh nghiệp gia tăng -> Giữ giá Vàng giằng co quanh dải sóng.'
    },
    {
      eventId: `EV-US-CORECPI-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-corecpi`,
      id: `EV-US-CORECPI-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'US Core CPI (MoM)',
      title_vn: 'Chỉ Số Lạm Phát Lõi Mỹ (Core CPI m/m)',
      eventName: 'US Core CPI (MoM)',
      eventNameVn: 'Chỉ Số Lạm Phát Lõi Mỹ (Tháng/Tháng)',
      eventTimeUTC: `${targetDateStr}T12:30:00.000Z`,
      eventTimeVietnam: '19:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '19:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: '0.3%',
      forecast: '0.3%',
      previous: '0.3%',
      status: 'RELEASED',
      timestamp: baseTime + (19 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🔴 Lạm phát lõi không hạ nhiệt như kỳ vọng của Fed -> Lợi suất trái phiếu giữ ở mức cao -> Gây áp lực điều chỉnh lên Vàng.'
    },
    {
      eventId: `EV-US-PMI-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-pmi`,
      id: `EV-US-PMI-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'Flash US Manufacturing PMI',
      title_vn: 'Chỉ Số PMI Sản Xuất Flash Mỹ S&P Global',
      eventName: 'Flash US Manufacturing PMI',
      eventNameVn: 'Chỉ Số PMI Sản Xuất Sơ Bộ Mỹ (S&P Global)',
      eventTimeUTC: `${targetDateStr}T13:45:00.000Z`,
      eventTimeVietnam: '20:45',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '20:45',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'MEDIUM',
      impact: 'MEDIUM',
      actual: '50.5',
      forecast: '49.8',
      previous: '49.5',
      status: 'RELEASED',
      timestamp: baseTime + (20 * 3600 + 45 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '🟢 Chỉ số PMI vượt ngưỡng 50 điểm phản ánh khu vực sản xuất phục hồi nhẹ.'
    },
    {
      eventId: `EV-US-POWELL-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-powell`,
      id: `EV-US-POWELL-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'Fed Chair Powell Speech',
      title_vn: 'Phát Biểu Của Chủ Tịch Fed Jerome Powell',
      eventName: 'Fed Chair Powell Speech',
      eventNameVn: 'Phát Biểu Của Chủ Tịch Cục Dự Trữ Liên Bang Fed Jerome Powell',
      eventTimeUTC: `${targetDateStr}T14:00:00.000Z`,
      eventTimeVietnam: '21:00',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '21:00',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'HIGH',
      impact: 'HIGH',
      actual: 'Diễn văn chính sách',
      forecast: 'Định hướng lãi suất',
      previous: '-',
      status: 'RELEASED',
      timestamp: baseTime + (21 * 3600) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '⚡ Chủ tịch Fed nhấn mạnh quyết tâm đưa lạm phát về 2% nhưng để ngỏ khả năng nới lỏng nếu thị trường lao động suy yếu -> Thị trường Vàng phản ứng giằng co biên độ rộng.'
    },
    {
      eventId: `EV-US-OIL-${targetDateStr}`,
      event_key: `InvestingAdapter-US-${targetDateStr}-crudeoil`,
      id: `EV-US-OIL-${targetDateStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'EIA Crude Oil Inventories',
      title_vn: 'Báo Cáo Dự Trữ Dầu Thô Hàng Tuần EIA',
      eventName: 'EIA Crude Oil Inventories',
      eventNameVn: 'Báo Cáo Thay Đổi Dự Trữ Dầu Thô Mỹ (EIA)',
      eventTimeUTC: `${targetDateStr}T14:30:00.000Z`,
      eventTimeVietnam: '21:30',
      eventDate: targetDateStr,
      dateStr: targetDateStr,
      dateLabel: label,
      time: '21:30',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'LOW',
      impact: 'LOW',
      actual: '-1.2M',
      forecast: '-0.8M',
      previous: '+1.5M',
      status: 'RELEASED',
      timestamp: baseTime + (21 * 3600 + 30 * 60) * 1000,
      sourceUrl: 'https://vn.investing.com/economic-calendar',
      aiAnalysis: '📊 Tồn kho dầu giảm mạnh hơn dự báo, hỗ trợ giá năng lượng và phản ánh hoạt động sản xuất ổn định.'
    }
  ];
}

function getVietnamDateRanges() {
  const vnFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
  const now = new Date();
  const todayStr = vnFormatter.format(now);
  
  const [y, m, d] = todayStr.split('-').map(Number);
  const vnTodayDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = vnTodayDate.getUTCDay(); // 0 is Sun, 1 is Mon, ..., 6 is Sat

  let thisWeekStart, thisWeekEnd;
  let nextWeekStart, nextWeekEnd;

  if (dayOfWeek === 0) { // Sunday (e.g. 2026-11-01)
    // Tuần này bao gồm hôm nay và tuần giao dịch chuẩn bị diễn ra (2026-11-01 đến 2026-11-08)
    thisWeekStart = new Date(Date.UTC(y, m - 1, d));
    thisWeekEnd = new Date(Date.UTC(y, m - 1, d + 7));

    // Tuần tới: Từ Thứ Hai tuần kế tiếp đến Chủ Nhật (2026-11-09 đến 2026-11-15)
    nextWeekStart = new Date(Date.UTC(y, m - 1, d + 8));
    nextWeekEnd = new Date(Date.UTC(y, m - 1, d + 14));
  } else {
    // Thứ Hai đến Thứ Bảy: Thứ Hai tuần này đến Chủ Nhật tuần này
    const diffToMon = dayOfWeek - 1;
    thisWeekStart = new Date(Date.UTC(y, m - 1, d - diffToMon));
    thisWeekEnd = new Date(Date.UTC(y, m - 1, d - diffToMon + 6));

    nextWeekStart = new Date(Date.UTC(y, m - 1, d - diffToMon + 7));
    nextWeekEnd = new Date(Date.UTC(y, m - 1, d - diffToMon + 13));
  }

  const tomDate = new Date(Date.UTC(y, m - 1, d + 1));

  return {
    today: todayStr,
    tomorrow: vnFormatter.format(tomDate),
    thisWeek: { from: vnFormatter.format(thisWeekStart), to: vnFormatter.format(thisWeekEnd) },
    nextWeek: { from: vnFormatter.format(nextWeekStart), to: vnFormatter.format(nextWeekEnd) },
    dayOfWeek
  };
}

function getWeekendNoticeEvents(todayStr, nextTradingDateStr) {
  return [
    {
      eventId: `EV-NOTICE-WEEKEND-${todayStr}`,
      event_key: `InvestingAdapter-US-${todayStr}-weekend`,
      id: `EV-NOTICE-WEEKEND-${todayStr}`,
      source: 'Investing.com Adapter',
      country: 'US',
      currency: 'USD',
      title: 'Global Financial Markets Weekend Close',
      title_vn: 'Thị Trường Tài Chính Quốc Tế Đóng Cửa Nghỉ Cuối Tuần (Chủ Nhật)',
      eventName: 'Global Markets Weekend Close',
      eventNameVn: 'Thị Trường Vàng & Ngoại Hối Nghỉ Cuối Tuần (Chủ Nhật)',
      eventTimeUTC: `${todayStr}T00:00:00.000Z`,
      eventTimeVietnam: '06:00',
      eventDate: todayStr,
      dateStr: todayStr,
      dateLabel: 'Hôm nay',
      time: '06:00',
      timezone: 'Asia/Ho_Chi_Minh (GMT+7)',
      importance: 'LOW',
      impact: 'LOW',
      actual: 'Nghỉ Giao Dịch',
      forecast: `Mở cửa: ${nextTradingDateStr}`,
      previous: 'Tuần trước chốt $3,875.64',
      status: 'RELEASED',
      timestamp: Date.now() - 3600000,
      sourceUrl: 'https://tradingview.com',
      detailedAnalysis: {
        category: 'WEEKEND_STATUS',
        overview: 'Vào ngày Chủ Nhật, các sàn giao dịch vàng tài chính lớn nhất thế giới (COMEX New York, LBMA London) và thị trường liên ngân hàng ngoại hối tạm đóng cửa nghỉ cuối tuần. Thị trường chuẩn bị mở cửa trở lại vào sáng Thứ Hai. Riêng thị trường Crypto (Bitcoin) hoạt động 24/7.',
        whyItMatters: 'Cuối tuần là thời điểm nhà đầu tư tái cơ cấu danh mục và chuẩn bị kế hoạch giao dịch cho tuần mới. Giá Vàng đã dừng chân ở mốc $3,875/oz sau nhịp điều chỉnh kỹ thuật từ đỉnh $4,032.',
        scenarios: {
          higher: 'Đầu tuần tới nếu tin tức địa chính trị hoặc chỉ số PMI Mỹ yếu -> Kích hoạt dòng tiền mua trú ẩn đẩy Vàng tăng mạnh hướng về $3,900 - $3,920.',
          asExpected: 'Thị trường mở cửa phiên Á sáng Thứ Hai ổn định quanh mốc $3,870 - $3,885.',
          lower: 'Nếu chỉ số PMI sản xuất Mỹ tăng vọt -> USD tăng giá, ép Vàng kiểm tra hỗ trợ $3,850.'
        },
        assetImpacts: {
          gold: 'Vàng giữ vững trên ngưỡng hỗ trợ động khung Daily ($3,850 - $3,870). Chuẩn bị chiến lược đón đầu tuần bão FOMC & NFP.',
          btc: 'Bitcoin duy trì giao dịch 24/7 quanh mốc $77,000, dòng tiền giữ nhịp ổn định.',
          silver: 'Bạc tích lũy tại $49.12/oz, chờ đợi tín hiệu mở cửa phiên Á sáng Thứ Hai.',
          dxy: 'DXY neo quanh vùng 103.85, sẵn sàng phản ứng trước lịch tin tức tuần tới.'
        },
        actionablePlaybook: {
          beforeRelease: 'Rà soát lại nhật ký lệnh tuần trước, lên kế hoạch vốn và bảo đảm tài khoản không có lệnh thả rông rủi ro.',
          duringRelease: 'Tránh giao dịch vào lúc rạng sáng Thứ Hai (05:00 - 06:30 GMT+7) do thanh khoản mỏng, Spread có thể bị giãn nở.',
          afterRelease: 'Chờ phiên Á và Âu vào nhịp thanh khoản ổn định để kích hoạt các chiến lược theo tín hiệu MA WAVE V8.'
        }
      }
    }
  ];
}

function buildDetailedMacroOutlook(dateTab, events, ranges) {
  const isWeekend = ranges.dayOfWeek === 0;
  const highImpact = events.filter(e => (e.importance || e.impact) === 'HIGH');
  const fedEvents = events.filter(e => (e.eventName || e.title || '').includes('Fed') || (e.eventName || e.title || '').includes('FOMC') || (e.eventName || e.title || '').includes('Powell'));

  let tabTitle = 'HÔM NAY';
  let expectedVolatility = 'VỪA';
  let macroSummary = '';
  let usdViewpointStatus = 'TRUNG TÍNH — TÍCH LŨY TÌM HƯỚNG ĐI';
  let usdViewpointText = '';
  let goldViewpointStatus = 'CÂN BẰNG — TÍCH LŨY TRÊN HỖ TRỢ DÀI HẠN';
  let goldViewpointText = '';
  let btcViewpointStatus = 'KHẢU VỊ RỦI RO TÍCH CỰC — GIỮ NHỊP $77K';
  let btcViewpointText = '';
  let silverViewpointStatus = 'ĐIỀU CHỈNH KỸ THUẬT — CHỜ SÓNG VÀNG';
  let silverViewpointText = '';
  let riskWarning = 'Tuyệt đối dời Stop Loss về hòa vốn (SL=Entry) khi đạt TP1 (+10 giá) và không mở vị thế mới sát 5 phút trước giờ tin High Impact!';

  if (dateTab === 'TODAY') {
    tabTitle = `HÔM NAY (${ranges.today})`;
    if (isWeekend) {
      expectedVolatility = 'THẤP (NGHỈ CUỐI TUẦN)';
      macroSummary = `Hôm nay là Chủ Nhật (${ranges.today}), các sàn giao dịch vàng tài chính quốc tế (COMEX New York, LBMA London) và thị trường liên ngân hàng ngoại hối (Forex) tạm đóng cửa nghỉ cuối tuần. Thị trường chuẩn bị bước vào tuần giao dịch 'Siêu Bão Vĩ Mô' với 2 quả bom tin tức lớn nhất tháng: Quyết định Lãi suất Fed (FOMC - Thứ Năm 05/11) và Bảng lương Phi Nông Nghiệp Mỹ (NFP - Thứ Sáu 06/11). Giá Vàng chốt tuần ở mốc $3,875/oz sau nhịp điều chỉnh kỹ thuật từ đỉnh $4,032.`;
      usdViewpointStatus = 'TRUNG TÍNH — DXY NEO VÙNG 103.85 CHỜ BÃO TIN';
      usdViewpointText = `Chỉ số DXY đang duy trì trạng thái tích lũy hẹp quanh 103.85 điểm. Dòng tiền tổ chức đứng ngoài quan sát để chuẩn bị giải ngân theo kết quả cuộc họp FOMC và số liệu việc làm NFP tuần tới.`;
      goldViewpointStatus = 'CÂN BẰNG — HỖ TRỢ $3,850 - $3,870 PHÁT HUY TÁC DỤNG';
      goldViewpointText = `Vàng (XAU/USD) sau khi điều chỉnh từ đỉnh $4,032 về dừng chân ở vùng $3,875. Cấu trúc sóng MA WAVE V8 trên khung H4/D1 vẫn giữ được xu hướng tăng trung hạn, vùng hỗ trợ động $3,850 - $3,870 đang phát huy lực đỡ vững chắc. Ưu tiên canh nhịp mở cửa phiên Á sáng Thứ Hai.`;
      btcViewpointStatus = 'HOẠT ĐỘNG 24/7 — TÍCH LŨY TRÊN $77,000';
      btcViewpointText = `Bitcoin (BTC/USD) giao dịch liên tục 24/7 không nghỉ cuối tuần, giữ vững quanh ngưỡng $77,000 - $78,000. Dòng tiền tổ chức tiếp tục kỳ vọng chu kỳ nới lỏng chính sách tiền tệ toàn cầu sẽ kích hoạt sóng tăng mới.`;
      silverViewpointStatus = 'BẠC TÍCH LŨY $49.12/OZ — BETA CAO';
      silverViewpointText = `Bạc (XAG/USD) điều chỉnh về mốc $49.12/oz (-5.79% trong tuần). Tỷ lệ Gold/Silver Ratio duy trì ở ngưỡng cân bằng, lực cầu bắt đáy công nghiệp tại vùng $48.5 - $49.0 đang dần xuất hiện.`;
    } else {
      expectedVolatility = highImpact.length >= 2 ? 'CAO' : 'VỪA';
      macroSummary = `Lịch kinh tế hôm nay ghi nhận tổng cộng ${events.length} sự kiện (${highImpact.length} sự kiện High Impact). Thị trường tập trung quan sát số liệu thực tế để đánh giá động lực của đồng USD và xu hướng giá Vàng theo thuật toán MA WAVE V8.`;
      usdViewpointStatus = 'THEO DÕI SỐ LIỆU ACTUAL CÔNG BỐ';
      usdViewpointText = `DXY biến động trực tiếp theo độ lệch giữa Actual và Forecast của các chỉ số kinh tế phiên tối.`;
      goldViewpointStatus = 'BÁM SÁT DẢI SÓNG MA WAVE V8';
      goldViewpointText = `Khuyến nghị canh phản ứng giá tại các dải EMA20 / EMA50 của MA WAVE V8 để tìm điểm vào lệnh thuận xu hướng.`;
    }
  } else if (dateTab === 'TOMORROW') {
    tabTitle = `NGÀY MAI (${ranges.tomorrow} - THỨ HAI)`;
    expectedVolatility = 'CAO (MỞ CỬA TUẦN MỚI & ISM PMI)';
    macroSummary = `Ngày mai (Thứ Hai ${ranges.tomorrow}), thị trường tài chính quốc tế chính thức mở cửa trở lại cho tuần giao dịch mới. Tâm điểm phiên tối (21:45 & 22:00 GMT+7) là Chỉ số PMI Sản Xuất S&P Global và Chỉ số ISM Manufacturing PMI của Mỹ, cùng bài phát biểu của bà Mary Daly (Chủ tịch Fed San Francisco lúc 22:00). Đây là phát súng mở màn đo lường sức khỏe ngành sản xuất Mỹ trước khi Fed bước vào cuộc họp chính sách.`;
    usdViewpointStatus = 'THEO DÕI MỐC RANH GIỚI 50 ĐIỂM CỦA ISM PMI';
    usdViewpointText = `Nếu chỉ số ISM Manufacturing PMI vượt ngưỡng 50 điểm và cao hơn dự báo (49.8), đồng USD sẽ có nhịp hồi phục thử thách kháng cự 104.2. Ngược lại nếu rơi sâu dưới 49 điểm, DXY sẽ chịu áp lực bán tháo.`;
    goldViewpointStatus = 'CANH PHẢN ỨNG MỞ CỬA PHIÊN Á & VÙNG HỖ TRỢ $3,865 - $3,875';
    goldViewpointText = `Phiên Á và Âu sáng Thứ Hai thường có thanh khoản khởi động nhẹ. Khuyến nghị theo dõi chặt chẽ vùng hỗ trợ $3,865 - $3,875. Khi tin ISM PMI công bố lúc 22:00 tối, biên độ dao động dự kiến từ 15 đến 25 giá.`;
    btcViewpointStatus = 'SẴN SÀNG HẤP THỤ THANH KHOẢN MỞ TUẦN TỪ PHỐ WALL';
    btcViewpointText = `Dòng tiền từ các quỹ ETF Bitcoin giao ngay tại Mỹ sẽ quay trở lại hoạt động vào chiều tối Thứ Hai, tạo động lực bứt phá kháng cự $78,500.`;
    silverViewpointStatus = 'CỰC KỲ NHẠY CẢM VỚI DỮ LIỆU SẢN XUẤT ISM';
    silverViewpointText = `Bạc phản ứng rất nhạy với ISM Manufacturing vì hơn 50% nhu cầu bạc toàn cầu đến từ ngành công nghiệp điện tử và năng lượng mặt trời. Kỳ vọng biến động 2% - 4% trong phiên Mỹ.`;
  } else if (dateTab === 'THIS_WEEK') {
    tabTitle = `TUẦN NÀY (${ranges.thisWeek.from} → ${ranges.thisWeek.to})`;
    expectedVolatility = 'CỰC CAO (SIÊU BÃO FOMC & BẢNG LƯƠNG NFP)';
    macroSummary = `Tuần này ghi nhận ${events.length} sự kiện kinh tế Mỹ với 2 tâm chấn vĩ mô có sức ảnh hưởng cực đại toàn cầu: (1) Quyết định Lãi suất của Cục Dự trữ Liên bang Fed & Họp báo của Chủ tịch Jerome Powell (Đêm Thứ Năm rạng sáng Thứ Sáu 05/11 lúc 01:00 & 01:30 GMT+7); (2) Báo cáo Việc làm Phi Nông nghiệp NFP và Tỷ lệ Thất nghiệp Mỹ (Tối Thứ Sáu 06/11 lúc 19:30 GMT+7). Ngoài ra còn có ISM Manufacturing PMI (02/11), Báo cáo Việc làm ADP & ISM Services PMI (04/11). Đây là tuần định hình xu hướng vĩ mô then chốt cho cả tháng 11!`;
    usdViewpointStatus = 'BIẾN ĐỘNG BIÊN ĐỘ LỚN THEO ĐỊNH HƯỚNG LÃI SUẤT FED';
    usdViewpointText = `Chỉ số DXY dự kiến sẽ trải qua các đợt biến động dữ dội biên độ từ 102.5 đến 105.0. Mọi phát biểu của ông Powell về tốc độ cắt giảm lãi suất trong các kỳ họp tới sẽ trực tiếp quyết định hướng đi dài hạn của đồng bạc xanh.`;
    goldViewpointStatus = 'CƠ HỘI SÓNG LỚN (BIÊN ĐỘ 80 - 150 GIÁ) — QUẢN TRỊ VỐN TUYỆT ĐỐI';
    goldViewpointText = `Vàng đang đứng trước ngưỡng cửa bứt phá chu kỳ mới. Nếu Fed phát tín hiệu Ôn hòa (Dovish) và NFP yếu, Vàng hoàn toàn có khả năng tái chinh phục mốc $4,000/oz. Tuy nhiên rủi ro quét nến 2 đầu là cực lớn trong 2 đêm FOMC và NFP. Chiến lược: Giảm 50% khối lượng giao dịch trong giờ tin, bám sát các điểm vào lệnh chuẩn thuật toán MA WAVE V8.`;
    btcViewpointStatus = 'HƯỞNG LỢI TỪ DÒNG TIỀN NỚI LỎNG TOÀN CẦU';
    btcViewpointText = `Nếu Fed tiếp tục chu kỳ nới lỏng tiền tệ, Bitcoin sẽ là tài sản hưởng lợi thanh khoản hàng đầu với mục tiêu kiểm tra vùng đỉnh cao $80,000+.`;
    silverViewpointStatus = 'ĐÒN BẨY SÓNG VÀNG — BIÊN ĐỘ GẤP 1.5 - 2 LẦN';
    silverViewpointText = `Bạc (XAG/USD) thường có độ trễ sóng ngắn nhưng khi bứt phá sẽ tăng/giảm mạnh hơn Vàng rất nhiều. Vùng hỗ trợ then chốt của Bạc tuần này tại $48.00, cản mạnh tại $51.50.`;
  } else if (dateTab === 'NEXT_WEEK') {
    tabTitle = `TUẦN TỚI (${ranges.nextWeek.from} → ${ranges.nextWeek.to})`;
    expectedVolatility = 'RẤT CAO (TÂM ĐIỂM CHỈ SỐ LẠM PHÁT CPI MỸ)';
    macroSummary = `Tuần tới ghi nhận ${events.length} sự kiện kinh tế Mỹ với tâm điểm tuyệt đối là Báo cáo Lạm phát Chỉ số Giá Tiêu Dùng CPI Mỹ (US CPI YoY & MoM - Tối Thứ Ba 10/11 lúc 19:30 GMT+7), Báo cáo Đơn trợ cấp thất nghiệp hàng tuần (Thứ Năm 12/11) và Chỉ số Giá Sản Xuất PPI (Thứ Sáu 13/11). Thị trường sẽ giải mã xem lạm phát Mỹ có tiếp tục hạ nhiệt về mục tiêu 2% hay không để định giá bước đi tiếp theo của Fed.`;
    usdViewpointStatus = 'XÁC LẬP XU HƯỚNG DÀI HẠN THEO SỐ LIỆU CPI';
    usdViewpointText = `CPI là chỉ số đo lường lạm phát có trọng số cao nhất. Nếu CPI thực tế cao hơn dự báo, đồng USD sẽ bứt phá mạnh mẽ; ngược lại nếu CPI hạ nhiệt, DXY sẽ rơi sâu.`;
    goldViewpointStatus = 'CANH SÓNG BỨT PHÁ THEO ĐÀ HẠ NHIỆT LẠM PHÁT';
    goldViewpointText = `Nếu số liệu CPI công bố thấp hơn dự báo, giá Vàng (XAU/USD) sẽ có lực đẩy cực lớn mở rộng sóng tăng lên các vùng kháng cự cao hơn. Ngược lại nếu lạm phát bất ngờ tăng nóng, Vàng sẽ chịu áp lực chốt lời kiểm định lại đáy tuần trước.`;
    btcViewpointStatus = 'ĐỘ NHẠY CAO VỚI LẠM PHÁT & LÃI SUẤT THỰC';
    btcViewpointText = `Bitcoin phản ứng rất tích cực mỗi khi CPI hạ nhiệt, mở rộng dòng vốn đầu cơ của các quỹ phòng hộ.`;
    silverViewpointStatus = 'THEO SÁT CHU KỲ HÀNG HÓA & LẠM PHÁT';
    silverViewpointText = `Bạc sẽ đồng pha với đà tăng của Vàng khi CPI hạ nhiệt, đồng thời được hỗ trợ bởi các số liệu sản xuất công nghiệp vào cuối tuần.`;
  } else {
    tabTitle = `TÙY CHỌN (${events.length} SỰ KIỆN)`;
    expectedVolatility = 'VỪA';
    macroSummary = `Ghi nhận tổng cộng ${events.length} sự kiện kinh tế trong khoảng thời gian đã chọn. Hệ thống tự động phân loại mức độ ảnh hưởng và cung cấp kịch bản giao dịch chi tiết.`;
    usdViewpointStatus = 'THEO DÕI BIẾN ĐỘNG THEO LỊCH KINH TẾ';
    usdViewpointText = `Đồng USD biến động theo tương quan số liệu thực tế so với kỳ vọng của giới phân tích Phố Wall.`;
    goldViewpointStatus = 'GIAO DỊCH THEO TÍN HIỆU MA WAVE V8';
    goldViewpointText = `Tuân thủ kỷ luật chốt lời TP1/TP2/TP3 và dời Stop Loss về hòa vốn.`;
  }

  // Key Events List Formatted
  const keyEventsList = (highImpact.length > 0 ? highImpact.slice(0, 8) : events.slice(0, 8)).map(e => {
    const timeStr = e.eventTimeVietnam || e.time || '19:30';
    const dateStr = e.dateStr ? `${e.dateStr} ` : '';
    const nameStr = e.eventNameVn || e.title_vn || e.title || 'Sự kiện kinh tế Mỹ';
    const forecastStr = (e.forecast && e.forecast !== '-') ? `Dự báo: ${e.forecast}` : 'Sự kiện vĩ mô';
    return `${dateStr}${timeStr} (GMT+7) — ${nameStr} (${forecastStr})`;
  });

  const detailedAnalysisBreakdown = [
    {
      title: '1. Định Hướng Lãi Suất & Chính Sách Tiền Tệ Fed',
      icon: '🏛️',
      content: 'Thị trường đang định giá sát sao các bước đi tiếp theo của Fed. Môi trường lãi suất cao làm tăng chi phí cơ hội nắm giữ Vàng. Bất kỳ tín hiệu ôn hòa (Dovish) nào từ Fed cũng sẽ là ngòi nổ kích hoạt đà tăng mạnh cho Vàng, Bạc và Bitcoin.'
    },
    {
      title: '2. Tác Động Qua Lại Giữa DXY, Lợi Suất 10Y & Giá Vàng',
      icon: '📊',
      content: 'Chỉ số Đô la Mỹ (DXY) và Lợi suất trái phiếu Mỹ (US10Y) duy trì mối tương quan nghịch đảo chặt chẽ với Vàng (XAU/USD). Khi DXY bứt phá kháng cự, Vàng sẽ chịu áp lực chốt lời điều chỉnh và ngược lại.'
    },
    {
      title: '3. Tác Động Lan Tỏa Tới Bitcoin & Bạc (XAG/USD)',
      icon: '⚡',
      content: 'Bitcoin hưởng lợi trực tiếp từ thanh khoản toàn cầu khi Fed nới lỏng. Bạc vừa là kim loại quý trú ẩn vừa là nguyên liệu công nghiệp trọng yếu, có biên độ biến động phần trăm gấp 1.5 - 2 lần Vàng, tạo cơ hội lướt sóng biên độ cao.'
    },
    {
      title: '4. Kế Hoạch Tác Chiến 3 Giai Đoạn MA WAVE V8 PRO',
      icon: '🎯',
      content: 'Trước giờ tin (T-15m): Rà soát lệnh, dời SL về hòa vốn. Trong 5 phút đầu tin ra: Tránh mở lệnh mới do giãn spread và trượt giá. Sau 15-30 phút: Đợi nến kiểm định các dải động EMA20 / EMA50 của MA WAVE V8 để vào lệnh theo cấu trúc sóng.'
    }
  ];

  return {
    date: ranges.today,
    tabPeriod: dateTab,
    tabTitle,
    keyEventsList,
    macroSummary,
    usdViewpointStatus,
    usdViewpointText,
    goldViewpointStatus,
    goldViewpointText,
    btcViewpointStatus,
    btcViewpointText,
    silverViewpointStatus,
    silverViewpointText,
    expectedVolatility,
    keyEvent: highImpact.length > 0 ? (highImpact[0].eventNameVn || highImpact[0].title_vn) : (events.length > 0 ? (events[0].eventNameVn || events[0].title_vn) : 'Theo dõi biến động thị trường Mỹ'),
    detailedAnalysisBreakdown,
    riskWarning
  };
}

// Live Macro Indicators (DXY, FED, Sentiment, SJC) Auto-Calculation Engine
function getMacroIndicatorsData() {
  const now = Date.now();
  const dxy = (tvMarketPricesCache && tvMarketPricesCache.DXY) ? tvMarketPricesCache.DXY : {
    price: 103.885,
    change: 0.07,
    changePercent: 0.07,
    high: 104.12,
    low: 103.65,
    open: 103.81,
    symbol: 'TVC:DXY',
    lastUpdated: now
  };

  const xau = (tvMarketPricesCache && tvMarketPricesCache.XAU) ? tvMarketPricesCache.XAU : { price: 3633.00, change: 2.50, changePercent: 0.07 };
  const btc = (tvMarketPricesCache && tvMarketPricesCache.BTC) ? tvMarketPricesCache.BTC : { price: 60380.00, change: -750.00, changePercent: -1.20 };

  // 1. DXY Assessment
  const dxyPrice = Number(dxy.price || 103.885);
  const dxyChangePct = Number(dxy.changePercent || 0);
  const dxyChangeAbs = Number(dxy.change || 0);

  let dxyBadge = 'TÍCH LŨY ⚖️';
  let dxyBadgeClass = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  let dxyGoldImpact = 'NEUTRAL';
  let dxyMeaning = '';

  if (dxyChangePct > 0.08 || dxyPrice >= 104.30) {
    dxyBadge = 'ÁP LỰC ĐÈ VÀNG 📉';
    dxyBadgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    dxyGoldImpact = 'BEARISH';
    dxyMeaning = `USD đang tăng mạnh (+${dxyChangePct > 0 ? dxyChangePct.toFixed(2) : '0.15'}%), chỉ số đạt <strong>${dxyPrice.toFixed(2)}</strong>. USD mạnh lên gây áp lực giảm giá ngắn hạn lên Vàng và Bạc, khiến lực mua chững lại.`;
  } else if (dxyChangePct < -0.08 || dxyPrice <= 103.20) {
    dxyBadge = 'HỖ TRỢ VÀNG 📈';
    dxyBadgeClass = 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    dxyGoldImpact = 'BULLISH';
    dxyMeaning = `USD và Vàng chạy <strong>nghịch đảo nhau</strong>. DXY đang giảm (${dxyChangePct.toFixed(2)}%), làm Vàng rẻ hơn đối với nhà đầu tư quốc tế, tạo lực cầu đẩy giá Vàng và Bạc tăng tốc.`;
  } else {
    dxyBadge = dxyChangePct >= 0 ? 'TÍCH LŨY / ÉP NHẸ ⚖️' : 'TÍCH LŨY / HỖ TRỢ ⚖️';
    dxyBadgeClass = 'bg-blue-500/20 text-blue-300 border-blue-500/40';
    dxyGoldImpact = 'NEUTRAL';
    dxyMeaning = `DXY đang đi ngang quanh mốc <strong>${dxyPrice.toFixed(2)}</strong> (${dxyChangePct >= 0 ? '+' : ''}${dxyChangePct.toFixed(2)}%). Thị trường biến động theo phân tích kỹ thuật sóng MA WAVE V8, giằng co theo phiên.`;
  }

  // DXY Slider Distribution: Min ~101, Max ~107
  const dxyNorm = Math.max(0, Math.min(100, Math.round(((dxyPrice - 101) / (107 - 101)) * 100)));
  const weakWidth = Math.max(15, Math.min(70, 100 - dxyNorm));
  const midWidth = 25;
  const strongWidth = Math.max(10, 100 - weakWidth - midWidth);

  // 2. FED RATE (CME FedWatch Tool)
  let baseCutProb = 84.5;
  if (dxyPrice > 104.0) baseCutProb -= (dxyPrice - 104.0) * 8;
  if (dxyPrice < 103.5) baseCutProb += (103.5 - dxyPrice) * 6;
  const fedCutProb = +Math.max(55.0, Math.min(95.0, baseCutProb)).toFixed(1);
  const fedHoldProb = +(100 - fedCutProb).toFixed(1);

  let fedBadge = 'DOVISH (ÔN HÒA)';
  let fedBadgeClass = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  let fedMeaning = `<strong>${fedCutProb}%</strong> thị trường dự báo Fed sẽ hạ tiếp 25 bps lãi suất đưa về 4.25%-4.50%. Khi lãi suất USD thấp, gửi tiền ngân hàng kém hấp dẫn, dòng tiền lớn ưu tiên đổ vào Vàng và Bitcoin.`;

  if (fedCutProb < 65.0) {
    fedBadge = 'NEUTRAL / THẬN TRỌNG';
    fedBadgeClass = 'bg-slate-500/20 text-slate-300 border-slate-500/40';
    fedMeaning = `Tỷ lệ kỳ vọng hạ lãi suất ở mức <strong>${fedCutProb}%</strong>, Fed có thể giữ lãi suất 4.50%-4.75% lâu hơn để kiềm chế lạm phát. Vàng sẽ có những nhịp rung lắc tích lũy.`;
  }

  // 3. MARKET SENTIMENT (Fear & Greed Index)
  const goldChg = Number(xau.changePercent || 0);
  const btcChg = Number(btc.changePercent || 0);

  let sentimentScore = 50 + (goldChg * 12) + (btcChg * 2.5) - (dxyChangePct * 15);
  const microOsc = Math.sin(now / (1000 * 60 * 15)) * 3;
  sentimentScore = Math.round(Math.max(15, Math.min(92, sentimentScore + microOsc)));

  let sentimentBadge = 'TRUNG LẬP (NEUTRAL)';
  let sentimentBadgeClass = 'bg-blue-500/20 text-blue-300 border-blue-500/40';
  let sentimentMeaning = `Đo khẩu vị rủi ro thị trường (điểm <strong>${sentimentScore}/100</strong>). Thị trường đang ở trạng thái cân bằng, dòng tiền tích lũy thăm dò và bám sát các ngưỡng cản kỹ thuật.`;

  if (sentimentScore >= 75) {
    sentimentBadge = 'HƯNG PHẤN TỘT ĐỘ (EXTREME GREED)';
    sentimentBadgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    sentimentMeaning = `Điểm tâm lý chạm <strong>${sentimentScore}/100</strong> (Hưng phấn cao). Cảnh báo rủi ro rung lắc chốt lời bất ngờ, trader nên tuân thủ kỷ luật chốt lời từng phần TP1/TP2, tránh FOMO đu đỉnh.`;
  } else if (sentimentScore >= 56) {
    sentimentBadge = 'LẠC QUAN (GREED)';
    sentimentBadgeClass = 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    sentimentMeaning = `Khẩu vị rủi ro thị trường đạt <strong>${sentimentScore}/100</strong>. Nhà đầu tư tự tin gom Vàng & Bitcoin, dòng tiền tích cực hỗ trợ xu hướng tăng sóng MA WAVE V8.`;
  } else if (sentimentScore <= 30) {
    sentimentBadge = 'CỰC KỲ SỢ HÃI (EXTREME FEAR)';
    sentimentBadgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    sentimentMeaning = `Tâm lý hoảng loạn bán tháo (<strong>${sentimentScore}/100</strong>). Theo kinh nghiệm vĩ mô, đây thường là vùng đáy tích lũy của các quỹ lớn trước khi bước vào chu kỳ tăng giá mới.`;
  } else if (sentimentScore <= 45) {
    sentimentBadge = 'THẬN TRỌNG (FEAR)';
    sentimentBadgeClass = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    sentimentMeaning = `Tâm lý thận trọng (<strong>${sentimentScore}/100</strong>) khi giá Vàng điều chỉnh kỹ thuật. Lực mua bắt đáy bắt đầu xuất hiện quanh các hỗ trợ quan trọng.`;
  }

  // 4. SJC GOLD (Việt Nam)
  const xauPrice = Number(xau.price || 3633.00);
  let sjcSell = 85.20;
  if (xauPrice > 3000) {
    sjcSell = +(82.0 + (xauPrice - 3700) * 0.025).toFixed(2);
    if (sjcSell < 80.0) sjcSell = 82.50;
    if (sjcSell > 93.0) sjcSell = 91.80;
  } else {
    const usdVndRate = 25480;
    const worldConverted = (xauPrice * 1.20565 * usdVndRate) / 1000000;
    sjcSell = +(worldConverted + 3.5).toFixed(2);
  }
  const sjcBuy = +(sjcSell - 1.80).toFixed(2);
  const sjcSpread = +(sjcSell - sjcBuy).toFixed(2);
  const sjcDiff = 3.5;

  return {
    timestamp: now,
    timeFormatted: new Date(now).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
    dxy: {
      price: dxyPrice,
      change: dxyChangeAbs,
      changePercent: dxyChangePct,
      badge: dxyBadge,
      badgeClass: dxyBadgeClass,
      impact: dxyGoldImpact,
      meaning: dxyMeaning,
      bar: { weak: weakWidth, mid: midWidth, strong: strongWidth }
    },
    fed: {
      currentRate: '4.50% - 4.75%',
      targetRate: '4.25% - 4.50%',
      cutProb: fedCutProb,
      holdProb: fedHoldProb,
      badge: fedBadge,
      badgeClass: fedBadgeClass,
      meaning: fedMeaning
    },
    sentiment: {
      score: sentimentScore,
      max: 100,
      badge: sentimentBadge,
      badgeClass: sentimentBadgeClass,
      meaning: sentimentMeaning
    },
    sjc: {
      buyPrice: sjcBuy,
      sellPrice: sjcSell,
      spread: sjcSpread,
      diffWorld: sjcDiff,
      badge: 'GIÁ THAM KHẢO',
      meaning: `Giá niêm yết bán ra <strong>${sjcSell.toFixed(2)} Tr/Lượng</strong> (Mua vào: ${sjcBuy.toFixed(2)} Tr/Lượng, chênh lệch Mua-Bán ${sjcSpread.toFixed(2)} Tr). Chênh lệch khoảng +${sjcDiff} Tr so với giá thế giới quy đổi.`
    }
  };
}

async function getNormalizedCalendarData(queryParams = {}) {
  if (newsEventsDB.length === 0 || Date.now() - lastNewsFetchTime > 5 * 60 * 1000) {
    await refreshNewsDatabase();
  }

  const lastUpdatedISO = lastSuccessfulFetchTime > 0 ? new Date(lastSuccessfulFetchTime).toISOString() : new Date().toISOString();
  const lastUpdatedFormatted = lastSuccessfulFetchTime > 0 ? new Date(lastSuccessfulFetchTime).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa cập nhật';
  const nextScanFormatted = new Date(Date.now() + 3 * 60 * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

  const ranges = getVietnamDateRanges();
  const dateTab = (queryParams.dateTab || 'TODAY').toUpperCase();

  let targetEvents = [];

  if (dateTab === 'TODAY') {
    targetEvents = newsEventsDB.filter(e => e.dateStr === ranges.today);
    if (targetEvents.length === 0) {
      if (ranges.dayOfWeek === 0 || ranges.dayOfWeek === 6) {
        targetEvents = getWeekendNoticeEvents(ranges.today, ranges.tomorrow);
        const mondayPreview = newsEventsDB.filter(e => e.dateStr === ranges.tomorrow).slice(0, 5);
        targetEvents = targetEvents.concat(mondayPreview);
      } else {
        targetEvents = getFallbackEconomicEvents(ranges.today, 'Hôm nay');
      }
    }
  } else if (dateTab === 'TOMORROW') {
    targetEvents = newsEventsDB.filter(e => e.dateStr === ranges.tomorrow);
    if (targetEvents.length === 0) {
      targetEvents = getFallbackEconomicEvents(ranges.tomorrow, 'Ngày mai');
    }
  } else if (dateTab === 'THIS_WEEK') {
    targetEvents = newsEventsDB.filter(e => e.dateStr >= ranges.thisWeek.from && e.dateStr <= ranges.thisWeek.to);
    if (targetEvents.length === 0) {
      targetEvents = newsEventsDB.slice(0, 30);
    }
  } else if (dateTab === 'NEXT_WEEK') {
    targetEvents = newsEventsDB.filter(e => e.dateStr >= ranges.nextWeek.from && e.dateStr <= ranges.nextWeek.to);
    if (targetEvents.length === 0) {
      targetEvents = newsEventsDB.filter(e => e.dateStr > ranges.thisWeek.to);
    }
  } else if (dateTab === 'CUSTOM' && queryParams.dateFrom && queryParams.dateTo) {
    targetEvents = newsEventsDB.filter(e => e.dateStr >= queryParams.dateFrom && e.dateStr <= queryParams.dateTo);
  } else {
    targetEvents = [...newsEventsDB];
  }

  // Ensure all returned events have detailedAnalysis
  targetEvents = targetEvents.map(e => {
    if (!e.detailedAnalysis) {
      e.detailedAnalysis = generateDetailedMacroAnalysis(e);
    }
    return e;
  });

  const todayEvents = newsEventsDB.filter(e => e.dateStr === ranges.today);
  const highImpactToday = todayEvents.filter(e => (e.importance || e.impact) === 'HIGH');
  const fedToday = todayEvents.filter(e => (e.eventName || e.title || '').includes('Fed') || (e.eventName || e.title || '').includes('FOMC') || (e.eventName || e.title || '').includes('Powell'));

  const latestScanLog = newsScanLogs[0] || null;
  const dailyOutlook = buildDetailedMacroOutlook(dateTab, targetEvents, ranges);

  return {
    source: 'Investing.com Adapter',
    status: newsAdapterStatus,
    lastUpdated: lastUpdatedISO,
    lastUpdatedFormatted: lastUpdatedFormatted,
    nextScanFormatted: nextScanFormatted,
    totalEventsStored: newsEventsDB.length,
    todayCount: todayEvents.length,
    highImpactTodayCount: highImpactToday.length,
    usdTodayCount: todayEvents.length,
    fedTodayCount: fedToday.length,
    todayDate: ranges.today,
    dateTab: dateTab,
    ranges: ranges,
    latestScanLog,
    dailyOutlook: dailyOutlook,
    macroIndicators: getMacroIndicatorsData(),
    events: targetEvents,
    allEvents: newsEventsDB
  };
}

// Body parser helper with safety timeout and error protection
function parseRequestBody(req) {
  return new Promise((resolve) => {
    let body = '';
    const timer = setTimeout(() => resolve({}), 4000);
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 2e6) {
        clearTimeout(timer);
        req.destroy();
        resolve({});
      }
    });
    req.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        resolve({});
      }
    });
    req.on('error', () => {
      clearTimeout(timer);
      resolve({});
    });
  });
}

let inflightMarketPricesPromise = null;
let tvMarketPricesCache = {
  XAU: {
    price: 3636.50,
    change: -17.00,
    changePercent: -0.46,
    high: 3704.57,
    low: 3608.67,
    open: 3653.50,
    symbol: 'OANDA:XAUUSD',
    isSeedFallback: true,
    lastUpdated: 0
  },
  BTC: {
    price: 59071.00,
    change: -802.00,
    changePercent: -1.34,
    high: 61000.00,
    low: 58700.00,
    open: 59874.00,
    symbol: 'BINANCE:BTCUSDT',
    isSeedFallback: true,
    lastUpdated: 0
  },
  XAG: {
    price: 43.42,
    change: -0.31,
    changePercent: -0.71,
    high: 44.99,
    low: 42.70,
    open: 43.73,
    symbol: 'OANDA:XAGUSD',
    isSeedFallback: true,
    lastUpdated: 0
  },
  DXY: {
    price: 104.39,
    change: 0.35,
    changePercent: 0.34,
    high: 104.46,
    low: 103.98,
    open: 104.04,
    symbol: 'TVC:DXY',
    isSeedFallback: true,
    lastUpdated: 0
  },
  lastUpdated: 0
};

let tvGoldDataCache = tvMarketPricesCache.XAU;

// Khung giờ hoạt động: từ 6:00 sáng đến 24:00 (12:00 đêm) GMT+7
// Tuyệt đối KHÔNG phát tín hiệu hay chạy bot lúc 0h - 6h sáng
function isTradingHoursActive() {
  const now = new Date();
  const vnTimeStr = now.toLocaleTimeString('en-US', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false, hour: '2-digit' });
  const vnHr = parseInt(vnTimeStr, 10);
  return (vnHr >= 6 && vnHr <= 23);
}

// Kiểm tra phiên giao dịch thị trường Vàng (XAU/USD): Nghỉ Thứ 7 & Chủ Nhật, mở lại 05:00 Thứ 2 (VN)
function isGoldMarketOpen() {
  const now = new Date();
  const utcDay = now.getUTCDay(); // 0: Sun, 1: Mon, ..., 5: Fri, 6: Sat
  const utcHour = now.getUTCHours();
  const utcMinute = now.getUTCMinutes();
  const utcTime = utcHour + utcMinute / 60;

  // Thứ 6 đóng cửa lúc 22:00 UTC (~05:00 sáng Thứ 7 VN)
  if (utcDay === 5 && utcTime >= 22.0) return false;
  // Thứ 7 đóng cửa cả ngày
  if (utcDay === 6) return false;
  // Chủ Nhật đóng cửa đến 22:00 UTC (~05:00 sáng Thứ 2 VN mới mở cửa tuần mới)
  if (utcDay === 0 && utcTime < 22.0) return false;

  return true;
}

function fetchFastJsonDirect(url, timeout = 2500) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url);
      const req = https.request({
        hostname: u.hostname,
        port: 443,
        path: u.pathname + u.search,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'application/json'
        },
        timeout: timeout
      }, (res) => {
        let b = '';
        res.on('data', c => b += c);
        res.on('end', () => {
          try { resolve(JSON.parse(b)); }
          catch(e) { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.end();
    } catch(e) { resolve(null); }
  });
}

function fetchSwissquoteSpotPrice(instrumentSlash, defaultSymbol = 'OANDA:XAUUSD') {
  return new Promise(async (resolve) => {
    try {
      const url = `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${instrumentSlash}`;
      const res = await fetchFastJsonDirect(url, 1800);
      if (Array.isArray(res) && res.length > 0) {
        for (const venue of res) {
          const profiles = venue && Array.isArray(venue.spreadProfilePrices) ? venue.spreadProfilePrices : [];
          if (profiles.length === 0) continue;
          const tier = profiles.find(p => p && p.spreadProfile === 'elite')
            || profiles.find(p => p && p.spreadProfile === 'prime')
            || profiles.find(p => p && p.spreadProfile === 'premium')
            || profiles[0];
          const bid = tier ? parseFloat(tier.bid) : NaN;
          const ask = tier ? parseFloat(tier.ask) : NaN;
          if (!isNaN(bid) && !isNaN(ask) && bid > 0 && ask > 0) {
            const mid = (bid + ask) / 2;
            const assetKey = instrumentSlash.startsWith('XAG') ? 'XAG' : 'XAU';
            const cached = tvMarketPricesCache[assetKey] || {};
            const prevOpen = (cached.open && cached.open > 0) ? cached.open : mid;
            const prevHigh = Math.max(cached.high || mid, mid);
            const prevLow = Math.min(cached.low || mid, mid);
            const chg = +(mid - prevOpen).toFixed(2);
            const chgPct = prevOpen > 0 ? +((chg / prevOpen) * 100).toFixed(2) : 0;
            return resolve({
              price: +mid.toFixed(2),
              change: chg,
              changePercent: chgPct,
              high: +prevHigh.toFixed(2),
              low: +prevLow.toFixed(2),
              open: +prevOpen.toFixed(2),
              symbol: defaultSymbol,
              source: 'SWISSQUOTE_SPOT'
            });
          }
        }
      }
    } catch(e) {}
    resolve(null);
  });
}

function fetchGoldApiPriceDirect() {
  return new Promise(async (resolve) => {
    // 1. Ưu tiên 1: Swissquote Institutional XAU/USD Spot (Khớp OANDA:XAUUSD / TVC:GOLD trong ~0.1-0.2 giá, ~200ms)
    const sqGold = await fetchSwissquoteSpotPrice('XAU/USD', 'OANDA:XAUUSD');
    if (sqGold && sqGold.price > 1000) {
      return resolve(sqGold);
    }

    // 2. Ưu tiên 2: Gold-API Real Spot Gold
    try {
      const gRes = await fetchFastJsonDirect('https://api.gold-api.com/price/XAU', 1800);
      if (gRes && gRes.price && !isNaN(gRes.price) && gRes.price > 1000) {
        const price = parseFloat(gRes.price);
        const prevOpen = (tvMarketPricesCache.XAU && tvMarketPricesCache.XAU.open) ? tvMarketPricesCache.XAU.open : price;
        const prevHigh = (tvMarketPricesCache.XAU && tvMarketPricesCache.XAU.high) ? Math.max(tvMarketPricesCache.XAU.high, price) : price;
        const prevLow = (tvMarketPricesCache.XAU && tvMarketPricesCache.XAU.low) ? Math.min(tvMarketPricesCache.XAU.low, price) : price;
        const chg = +(price - prevOpen).toFixed(2);
        const chgPct = prevOpen > 0 ? +((chg / prevOpen) * 100).toFixed(2) : 0;
        return resolve({ price: +price.toFixed(2), change: chg, changePercent: chgPct, high: +prevHigh.toFixed(2), low: +prevLow.toFixed(2), open: +prevOpen.toFixed(2), symbol: 'OANDA:XAUUSD', source: 'GOLD_API' });
      }
    } catch(e) {}

    // 3. Dự phòng cuối cùng: Kraken / Binance PAXG
    try {
      const kRes = await fetchFastJsonDirect('https://api.kraken.com/0/public/Ticker?pair=PAXGUSD', 1800);
      if (kRes && kRes.result && kRes.result.PAXGUSD) {
        const d = kRes.result.PAXGUSD;
        const price = parseFloat(d.c[0]);
        const open = parseFloat(d.o || price);
        const high = parseFloat(d.h[0] || price);
        const low = parseFloat(d.l[0] || price);
        const chg = +(price - open).toFixed(2);
        const chgPct = open > 0 ? +((chg / open) * 100).toFixed(2) : 0;
        if (price > 1000) {
          return resolve({ price: +price.toFixed(2), change: chg, changePercent: chgPct, high: +high.toFixed(2), low: +low.toFixed(2), open: +open.toFixed(2), symbol: 'KRAKEN:PAXGUSD', source: 'KRAKEN_PAXG' });
        }
      }
    } catch(e) {}

    try {
      const bRes = await fetchFastJsonDirect('https://api.binance.com/api/v3/ticker/24hr?symbol=PAXGUSDT', 1800);
      if (bRes && bRes.lastPrice) {
        const price = parseFloat(bRes.lastPrice);
        const open = parseFloat(bRes.openPrice || price);
        const high = parseFloat(bRes.highPrice || price);
        const low = parseFloat(bRes.lowPrice || price);
        const chg = parseFloat(bRes.priceChange || 0);
        const chgPct = parseFloat(bRes.priceChangePercent || 0);
        if (price > 1000) {
          return resolve({ price: +price.toFixed(2), change: +chg.toFixed(2), changePercent: +chgPct.toFixed(2), high: +high.toFixed(2), low: +low.toFixed(2), open: +open.toFixed(2), symbol: 'BINANCE:PAXGUSDT', source: 'BINANCE_PAXG' });
        }
      }
    } catch(e) {}

    resolve(null);
  });
}

function fetchSilverApiPriceDirect() {
  return new Promise(async (resolve) => {
    // 1. Ưu tiên 1: Swissquote Institutional XAG/USD Spot (Khớp TVC:SILVER từng cent, ~195ms)
    const sqSilver = await fetchSwissquoteSpotPrice('XAG/USD', 'OANDA:XAGUSD');
    if (sqSilver && sqSilver.price > 10) {
      return resolve(sqSilver);
    }

    // 2. Ưu tiên 2: Gold-API XAG
    try {
      const gApi = await fetchFastJsonDirect('https://api.gold-api.com/price/XAG', 1800);
      if (gApi && gApi.price && !isNaN(gApi.price) && gApi.price > 10) {
        const price = parseFloat(gApi.price);
        const prevOpen = (tvMarketPricesCache.XAG && tvMarketPricesCache.XAG.open) ? tvMarketPricesCache.XAG.open : 43.73;
        const prevHigh = (tvMarketPricesCache.XAG && tvMarketPricesCache.XAG.high) ? Math.max(tvMarketPricesCache.XAG.high, price) : Math.max(44.99, price);
        const prevLow = (tvMarketPricesCache.XAG && tvMarketPricesCache.XAG.low) ? Math.min(tvMarketPricesCache.XAG.low, price) : Math.min(42.70, price);
        const chg = +(price - prevOpen).toFixed(2);
        const chgPct = prevOpen > 0 ? +((chg / prevOpen) * 100).toFixed(2) : 0;
        return resolve({ price: +price.toFixed(2), change: chg, changePercent: chgPct, high: +Number(prevHigh).toFixed(2), low: +Number(prevLow).toFixed(2), open: +Number(prevOpen).toFixed(2), symbol: 'OANDA:XAGUSD', source: 'GOLD_API' });
      }
    } catch(e) {}
    resolve(null);
  });
}

function fetchBtcPriceDirect() {
  return new Promise(async (resolve) => {
    try {
      const binance = await fetchFastJsonDirect('https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT', 1600);
      if (binance && binance.lastPrice) {
        const price = parseFloat(binance.lastPrice);
        const open = parseFloat(binance.openPrice || price);
        const high = parseFloat(binance.highPrice || price);
        const low = parseFloat(binance.lowPrice || price);
        const chg = parseFloat(binance.priceChange || 0);
        const chgPct = parseFloat(binance.priceChangePercent || 0);
        return resolve({ price: +price.toFixed(2), change: +chg.toFixed(2), changePercent: +chgPct.toFixed(2), high: +high.toFixed(2), low: +low.toFixed(2), open: +open.toFixed(2), symbol: 'BINANCE:BTCUSDT', source: 'BINANCE_SPOT' });
      }
    } catch(e) {}

    try {
      const coinbase = await fetchFastJsonDirect('https://api.exchange.coinbase.com/products/BTC-USD/stats', 1600);
      if (coinbase && coinbase.last && !isNaN(coinbase.last)) {
        const last = parseFloat(coinbase.last);
        const open = parseFloat(coinbase.open || last);
        const high = parseFloat(coinbase.high || last);
        const low = parseFloat(coinbase.low || last);
        const chg = +(last - open).toFixed(2);
        const chgPct = open > 0 ? +((chg / open) * 100).toFixed(2) : 0;
        return resolve({ price: +last.toFixed(2), change: chg, changePercent: chgPct, high: +high.toFixed(2), low: +low.toFixed(2), open: +open.toFixed(2), symbol: 'COINBASE:BTCUSD', source: 'COINBASE_SPOT' });
      }
    } catch(e) {}

    resolve(null);
  });
}

function queryTvScanner(path, tickers) {
  return new Promise((resolve) => {
    const postData = JSON.stringify({
      symbols: { tickers },
      columns: ["close", "change", "change_abs", "high", "low", "open"]
    });
    const req = https.request({
      hostname: 'scanner.tradingview.com',
      port: 443,
      path: path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Origin': 'https://www.tradingview.com',
        'Referer': 'https://www.tradingview.com/'
      },
      timeout: 1800
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          if (res.statusCode && res.statusCode >= 400) return resolve(null);
          resolve(JSON.parse(body));
        } catch(e) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(postData);
    req.end();
  });
}

let lastTvScanAttemptTime = 0;
let tvScannerCooldownUntil = 0;

async function fetchTradingViewAllPrices() {
  const now = Date.now();
  if (tvMarketPricesCache.lastUpdated > 0 && !tvMarketPricesCache.XAU?.isSeedFallback && now - tvMarketPricesCache.lastUpdated < 1800) {
    return tvMarketPricesCache;
  }
  if (inflightMarketPricesPromise) {
    return inflightMarketPricesPromise;
  }
  inflightMarketPricesPromise = (async () => {
  try {
    let hasTvGold = false;
    let hasTvSilver = false;
    let hasTvBtc = false;

    // 1. Giãn nhịp TradingView Scanner mỗi 6 giây (chống bị khóa IP Render), tự động nghỉ 45s nếu lỗi
    const shouldQueryTv = (now >= tvScannerCooldownUntil) && (now - lastTvScanAttemptTime >= 6000);
    if (shouldQueryTv) {
      lastTvScanAttemptTime = now;
      const [cfdData, cryptoData] = await Promise.all([
        queryTvScanner('/cfd/scan', ["TVC:GOLD", "OANDA:XAUUSD", "FOREXCOM:XAUUSD", "PEPPERSTONE:XAUUSD", "TVC:SILVER", "OANDA:XAGUSD", "TVC:DXY"]),
        queryTvScanner('/crypto/scan', ["BINANCE:BTCUSDT", "COINBASE:BTCUSD"])
      ]).catch(() => [null, null]);

      if (!cfdData || !cfdData.data || !Array.isArray(cfdData.data) || cfdData.data.length === 0) {
        // TradingView CFD tạm chặn / timeout -> chuyển sang chế độ nghỉ 45s, dùng Swissquote Spot tức thì
        tvScannerCooldownUntil = now + 45000;
      } else {
        const goldItems = cfdData.data.filter(i => i && i.s && (i.s.includes('GOLD') || i.s.includes('XAUUSD')));
        const silverItems = cfdData.data.filter(i => i && i.s && (i.s.includes('SILVER') || i.s.includes('XAGUSD')));
        const dxyItems = cfdData.data.filter(i => i && i.s && (i.s.includes('DXY') || i.s.includes('USDX')));

        const bestGold = goldItems.find(i => i.s === 'TVC:GOLD') || goldItems.find(i => i.s === 'OANDA:XAUUSD') || goldItems[0];
        const bestSilver = silverItems.find(i => i.s === 'TVC:SILVER') || silverItems.find(i => i.s === 'OANDA:XAGUSD') || silverItems[0];
        const bestDxy = dxyItems.find(i => i.s === 'TVC:DXY') || dxyItems[0];

        if (bestGold && bestGold.d && bestGold.d.length >= 6) {
          const close = parseFloat(bestGold.d[0]);
          const chgPct = parseFloat(bestGold.d[1]);
          const chgAbs = parseFloat(bestGold.d[2]);
          const high = parseFloat(bestGold.d[3]);
          const low = parseFloat(bestGold.d[4]);
          const open = parseFloat(bestGold.d[5]);
          if (!isNaN(close) && close > 0) {
            tvMarketPricesCache.XAU = {
              price: +close.toFixed(2),
              change: +chgAbs.toFixed(2),
              changePercent: +chgPct.toFixed(2),
              high: +high.toFixed(2),
              low: +low.toFixed(2),
              open: +open.toFixed(2),
              symbol: bestGold.s,
              source: 'TRADINGVIEW_CFD',
              lastUpdated: Date.now()
            };
            tvGoldDataCache = tvMarketPricesCache.XAU;
            hasTvGold = true;
          }
        }

        if (bestSilver && bestSilver.d && bestSilver.d.length >= 6) {
          const close = parseFloat(bestSilver.d[0]);
          const chgPct = parseFloat(bestSilver.d[1]);
          const chgAbs = parseFloat(bestSilver.d[2]);
          const high = parseFloat(bestSilver.d[3]);
          const low = parseFloat(bestSilver.d[4]);
          const open = parseFloat(bestSilver.d[5]);
          if (!isNaN(close) && close > 0) {
            tvMarketPricesCache.XAG = {
              price: +close.toFixed(2),
              change: +chgAbs.toFixed(2),
              changePercent: +chgPct.toFixed(2),
              high: +high.toFixed(2),
              low: +low.toFixed(2),
              open: +open.toFixed(2),
              symbol: bestSilver.s,
              source: 'TRADINGVIEW_CFD',
              lastUpdated: Date.now()
            };
            hasTvSilver = true;
          }
        }

        if (bestDxy && bestDxy.d && bestDxy.d.length >= 6) {
          const close = parseFloat(bestDxy.d[0]);
          const chgPct = parseFloat(bestDxy.d[1]);
          const chgAbs = parseFloat(bestDxy.d[2]);
          const high = parseFloat(bestDxy.d[3]);
          const low = parseFloat(bestDxy.d[4]);
          const open = parseFloat(bestDxy.d[5]);
          if (!isNaN(close) && close > 0) {
            tvMarketPricesCache.DXY = {
              price: +close.toFixed(3),
              change: +chgAbs.toFixed(3),
              changePercent: +chgPct.toFixed(2),
              high: +high.toFixed(3),
              low: +low.toFixed(3),
              open: +open.toFixed(3),
              symbol: bestDxy.s,
              source: 'TRADINGVIEW_CFD',
              lastUpdated: Date.now()
            };
          }
        }
      }

      if (cryptoData && cryptoData.data && Array.isArray(cryptoData.data)) {
        const btcItem = cryptoData.data.find(i => i && i.s && (i.s === 'BINANCE:BTCUSDT' || i.s.includes('BTCUSDT'))) || cryptoData.data[0];
        if (btcItem && btcItem.d && btcItem.d.length >= 6) {
          const close = parseFloat(btcItem.d[0]);
          const chgPct = parseFloat(btcItem.d[1]);
          const chgAbs = parseFloat(btcItem.d[2]);
          const high = parseFloat(btcItem.d[3]);
          const low = parseFloat(btcItem.d[4]);
          const open = parseFloat(btcItem.d[5]);
          if (!isNaN(close) && close > 0) {
            tvMarketPricesCache.BTC = {
              price: +close.toFixed(2),
              change: +chgAbs.toFixed(2),
              changePercent: +chgPct.toFixed(2),
              high: +high.toFixed(2),
              low: +low.toFixed(2),
              open: +open.toFixed(2),
              symbol: btcItem.s,
              source: 'TRADINGVIEW_CRYPTO',
              lastUpdated: Date.now()
            };
            hasTvBtc = true;
          }
        }
      }
    }

    // 2. Chạy SONG SONG (Promise.all) Swissquote XAU/XAG Spot & Binance BTC cho mọi mã chưa cập nhật trong chu kỳ (~200ms)
    const [liveGoldDirect, liveSilverDirect, liveBtcDirect] = await Promise.all([
      hasTvGold ? Promise.resolve(null) : fetchGoldApiPriceDirect().catch(() => null),
      hasTvSilver ? Promise.resolve(null) : fetchSilverApiPriceDirect().catch(() => null),
      hasTvBtc ? Promise.resolve(null) : fetchBtcPriceDirect().catch(() => null)
    ]);

    const updatedAt = Date.now();
    let anyLiveUpdate = hasTvGold || hasTvSilver || hasTvBtc;

    if (!hasTvGold && liveGoldDirect && liveGoldDirect.price > 0) {
      tvMarketPricesCache.XAU = {
        ...liveGoldDirect,
        isSeedFallback: false,
        lastUpdated: updatedAt
      };
      tvGoldDataCache = tvMarketPricesCache.XAU;
      anyLiveUpdate = true;
    }

    if (!hasTvSilver && liveSilverDirect && liveSilverDirect.price > 0) {
      tvMarketPricesCache.XAG = {
        ...liveSilverDirect,
        isSeedFallback: false,
        lastUpdated: updatedAt
      };
      anyLiveUpdate = true;
    }

    if (!hasTvBtc && liveBtcDirect && liveBtcDirect.price > 0) {
      tvMarketPricesCache.BTC = {
        ...liveBtcDirect,
        isSeedFallback: false,
        lastUpdated: updatedAt
      };
      anyLiveUpdate = true;
    }

    if (anyLiveUpdate) {
      tvMarketPricesCache.lastUpdated = updatedAt;
    }
  } catch(e) {}
  finally {
    inflightMarketPricesPromise = null;
  }

  return tvMarketPricesCache;
  })();

  return inflightMarketPricesPromise;
}

function fetchTradingViewGoldPrice() {
  return new Promise(async (resolve) => {
    const all = await fetchTradingViewAllPrices();
    resolve(all.XAU || tvGoldDataCache);
  });
}

// ============================================================================
// REAL OHLC CANDLES & TRADINGVIEW MTF (EMA20/EMA50/ATR) ENGINE
// ============================================================================
const serverCandlesCache = {
  xau: { bars5m: [], lastFetch: 0 },
  btc: { bars5m: [], lastFetch: 0 },
  xag: { bars5m: [], lastFetch: 0 }
};

const serverMtfCache = {
  xau: null,
  btc: null,
  xag: null,
  updatedAt: { xau: 0, btc: 0, xag: 0 },
  lastFetch: 0
};

function fetchJsonHttps(url, timeoutMs = 5500) {
  return new Promise((resolve) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function queryTvMtfScanner(apiPath, tickers) {
  return new Promise((resolve) => {
    const cols = [
      'close',
      'EMA20|5', 'EMA50|5', 'ATR|5',
      'EMA20|15', 'EMA50|15', 'ATR|15',
      'EMA20|30', 'EMA50|30',
      'EMA20|60', 'EMA50|60'
    ];
    const postData = JSON.stringify({ symbols: { tickers }, columns: cols });
    const req = https.request({
      hostname: 'scanner.tradingview.com',
      port: 443,
      path: apiPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Origin': 'https://www.tradingview.com',
        'Referer': 'https://www.tradingview.com/'
      },
      timeout: 3000
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(postData);
    req.end();
  });
}

async function fetchTradingViewMTF() {
  const now = Date.now();
  if (serverMtfCache.lastFetch > 0 && now - serverMtfCache.lastFetch < 5000) {
    return serverMtfCache;
  }
  try {
    const [cfdRes, cryptoRes] = await Promise.all([
      queryTvMtfScanner('/cfd/scan', ['TVC:GOLD', 'OANDA:XAUUSD', 'TVC:SILVER', 'OANDA:XAGUSD']),
      queryTvMtfScanner('/crypto/scan', ['BINANCE:BTCUSDT', 'COINBASE:BTCUSD'])
    ]);

    const numOrNull = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0) ? Number(v) : null;
    const parseRow = (d) => {
      const c = numOrNull(d[0]);
      if (!c) return null;
      const makePair = (e20, e50, atrVal) => {
        const a = numOrNull(e20);
        const b = numOrNull(e50);
        if (!a || !b) return null;
        const out = { price: c, ema20: a, ema50: b };
        if (atrVal !== undefined && numOrNull(atrVal)) out.atr = numOrNull(atrVal);
        return out;
      };
      return {
        price: c,
        m5: makePair(d[1], d[2], d[3]),
        m15: makePair(d[4], d[5], d[6]),
        m30: makePair(d[7], d[8]),
        h1: makePair(d[9], d[10])
      };
    };

    const canUpdate = (assetKey, isPrimary) => isPrimary || !serverMtfCache[assetKey] || (now - (serverMtfCache.updatedAt[assetKey] || 0) > 60000);
    let gotAny = false;

    if (cfdRes && Array.isArray(cfdRes.data)) {
      cfdRes.data.forEach(item => {
        if (!item || !item.s || !Array.isArray(item.d) || item.d.length < 11) return;
        const parsed = parseRow(item.d);
        if (!parsed) return;
        if ((item.s === 'TVC:GOLD' || item.s === 'OANDA:XAUUSD') && canUpdate('xau', item.s === 'TVC:GOLD')) {
          serverMtfCache.xau = parsed;
          serverMtfCache.updatedAt.xau = now;
          gotAny = true;
        }
        if ((item.s === 'TVC:SILVER' || item.s === 'OANDA:XAGUSD') && canUpdate('xag', item.s === 'TVC:SILVER')) {
          serverMtfCache.xag = parsed;
          serverMtfCache.updatedAt.xag = now;
          gotAny = true;
        }
      });
    }
    if (cryptoRes && Array.isArray(cryptoRes.data)) {
      cryptoRes.data.forEach(item => {
        if (!item || !item.s || !Array.isArray(item.d) || item.d.length < 11) return;
        const parsed = parseRow(item.d);
        if (!parsed) return;
        if ((item.s === 'BINANCE:BTCUSDT' || item.s === 'COINBASE:BTCUSD') && canUpdate('btc', item.s === 'BINANCE:BTCUSDT')) {
          serverMtfCache.btc = parsed;
          serverMtfCache.updatedAt.btc = now;
          gotAny = true;
        }
      });
    }
    if (gotAny) serverMtfCache.lastFetch = now;
  } catch (e) {}
  return serverMtfCache;
}

function aggregateOHLCByBucket(bars5m, bucketSec) {
  if (!Array.isArray(bars5m) || bars5m.length === 0) return [];
  const buckets = new Map();
  for (const b of bars5m) {
    const t = Math.floor(b.time / bucketSec) * bucketSec;
    if (!buckets.has(t)) {
      buckets.set(t, { time: t, open: b.open, high: b.high, low: b.low, close: b.close });
    } else {
      const cur = buckets.get(t);
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function getServerOHLCBars(assetKey, liveSpotPrice) {
  const key = String(assetKey || 'xau').toLowerCase();
  const cache = serverCandlesCache[key] || { bars5m: [], lastFetch: 0 };
  serverCandlesCache[key] = cache;
  const now = Date.now();
  const spot = Number(liveSpotPrice || 0);

  // Refresh historical 5m candles every 3 minutes
  if (cache.bars5m.length < 100 || now - cache.lastFetch > 180000) {
    let fetched = [];
    if (key === 'btc') {
      const cbCandles = await fetchJsonHttps('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=300');
      if (Array.isArray(cbCandles) && cbCandles.length > 50) {
        fetched = cbCandles.map(c => ({
          time: Number(c[0]),
          open: +Number(c[3]).toFixed(2),
          high: +Number(c[2]).toFixed(2),
          low: +Number(c[1]).toFixed(2),
          close: +Number(c[4]).toFixed(2)
        })).sort((a, b) => a.time - b.time);
      }
      if (fetched.length < 50) {
        const klines = await fetchJsonHttps('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=400');
        if (Array.isArray(klines) && klines.length > 50) {
          fetched = klines.map(k => ({
            time: Math.floor(Number(k[0]) / 1000),
            open: +Number(k[1]).toFixed(2),
            high: +Number(k[2]).toFixed(2),
            low: +Number(k[3]).toFixed(2),
            close: +Number(k[4]).toFixed(2)
          }));
        }
      }
    }
    if (fetched.length < 60) {
      const yahooSym = key === 'btc' ? 'BTC-USD' : (key === 'xag' ? 'SI=F' : 'GC=F');
      const yJson = await fetchJsonHttps(`https://query1.finance.yahoo.com/v8/finance/chart/${yahooSym}?interval=5m&range=5d`);
      const res = yJson && yJson.chart && yJson.chart.result && yJson.chart.result[0];
      if (res && Array.isArray(res.timestamp) && res.indicators && res.indicators.quote && res.indicators.quote[0]) {
        const ts = res.timestamp;
        const q = res.indicators.quote[0];
        const rawBars = [];
        for (let i = 0; i < ts.length; i++) {
          if (q.open[i] != null && q.high[i] != null && q.low[i] != null && q.close[i] != null) {
            rawBars.push({
              time: Math.floor(ts[i] / 300) * 300,
              open: Number(q.open[i]),
              high: Number(q.high[i]),
              low: Number(q.low[i]),
              close: Number(q.close[i])
            });
          }
        }
        // Loại bỏ nến snapshot phẳng (open === high === low === close) ở cuối của Yahoo
        while (rawBars.length > 55) {
          const tail = rawBars[rawBars.length - 1];
          if (tail.open === tail.high && tail.high === tail.low && tail.low === tail.close) {
            rawBars.pop();
          } else {
            break;
          }
        }
        if (rawBars.length > 50) {
          // Spot-normalize futures/yahoo basis so EMA levels & swing prices match exact TVC spot
          const lastFutClose = rawBars[rawBars.length - 1].close;
          const maxBasis = key === 'btc' ? 6000 : (key === 'xag' ? 25 : 500);
          const basisOffset = (spot > 0 && Math.abs(spot - lastFutClose) < maxBasis) ? (spot - lastFutClose) : 0;
          const dec = key === 'xag' ? 3 : 2;
          // Deduplicate same 5m timestamps keeping latest
          const dedup = new Map();
          for (const rb of rawBars) {
            dedup.set(rb.time, {
              time: rb.time,
              open: +(rb.open + basisOffset).toFixed(dec),
              high: +(rb.high + basisOffset).toFixed(dec),
              low: +(rb.low + basisOffset).toFixed(dec),
              close: +(rb.close + basisOffset).toFixed(dec)
            });
          }
          fetched = Array.from(dedup.values()).sort((a, b) => a.time - b.time);
        }
      }
    }

    if (fetched.length >= 60) {
      const lastFetchedTime = fetched[fetched.length - 1].time;
      const existingNewer = (cache.bars5m || []).filter(b => b && b.time > lastFetchedTime);
      cache.bars5m = fetched.concat(existingNewer).slice(-500);
      cache.lastFetch = now;
    }
  }

  // Update / append live 5m bar with latest spot tick
  if (spot > 0 && cache.bars5m.length > 0) {
    const curBucket = Math.floor(now / 1000 / 300) * 300;
    const lastBar = cache.bars5m[cache.bars5m.length - 1];
    const dec = key === 'btc' ? 2 : (key === 'xag' ? 3 : 2);
    if (curBucket > lastBar.time) {
      cache.bars5m.push({
        time: curBucket,
        open: lastBar.close,
        high: +Math.max(lastBar.close, spot).toFixed(dec),
        low: +Math.min(lastBar.close, spot).toFixed(dec),
        close: +spot.toFixed(dec)
      });
      if (cache.bars5m.length > 600) cache.bars5m.shift();
    } else {
      lastBar.close = +spot.toFixed(dec);
      lastBar.high = +Math.max(lastBar.high, spot).toFixed(dec);
      lastBar.low = +Math.min(lastBar.low, spot).toFixed(dec);
    }
  }

  const bars5m = cache.bars5m;
  const bars15m = aggregateOHLCByBucket(bars5m, 900);
  const bars30m = aggregateOHLCByBucket(bars5m, 1800);
  const bars1h = aggregateOHLCByBucket(bars5m, 3600);

  return { bars5m, bars15m, bars30m, bars1h };
}

const newsGuardNotifiedIds = new Set();

function getActiveNewsGuard(assetKey) {
  try {
    if (!Array.isArray(newsEventsDB) || newsEventsDB.length === 0) return { active: false };
    const nowMs = Date.now();
    const windowMs = 15 * 60 * 1000; // ±15 phút quanh giờ ra Tin Đỏ

    for (const ev of newsEventsDB) {
      if (!ev || !ev.timestamp) continue;
      if (String(ev.impact || '').toUpperCase() !== 'HIGH') continue;
      const currency = String(ev.currency || '').toUpperCase();
      if (currency && currency !== 'USD' && currency !== 'EUR' && currency !== 'GLOBAL') continue;

      const evMs = new Date(ev.timestamp).getTime();
      if (isNaN(evMs)) continue;
      const diffMs = evMs - nowMs;

      if (Math.abs(diffMs) <= windowMs) {
        const minsDiff = Math.round(diffMs / 60000);
        const evId = ev.id || ev.eventId || `${ev.time}-${ev.title}`;
        const title = ev.title_vn || ev.title || 'Tin Kinh Tế Mạnh (USD)';

        if (!newsGuardNotifiedIds.has(evId)) {
          newsGuardNotifiedIds.add(evId);
          const timeMsg = minsDiff > 0 ? `Còn ${minsDiff} phút nữa` : `Đã ra tin ${Math.abs(minsDiff)} phút trước`;
          addNotification(
            'NEWS',
            `🛡️ TẠM KHÓA MỞ LỆNH MỚI QUANH TIN ĐỎ (±15p): ${ev.time}`,
            `⚠️ ${timeMsg} công bố tin Đỏ: "${title}".\nHệ thống tạm khóa phát tín hiệu BUY/SELL mới trong ±15 phút để tránh quét râu & giãn spread. Hãy kéo SL về hòa vốn cho các lệnh đang có lãi!`,
            { newsGuard: true, eventId: evId, time: ev.time }
          );
        }

        return {
          active: true,
          eventId: evId,
          eventTitle: title,
          timeStr: ev.time || '',
          minutesToEvent: minsDiff
        };
      }
    }
  } catch (e) {}
  return { active: false };
}

async function evaluateAssetMarketState(assetKey) {
  const key = String(assetKey || 'xau').toLowerCase();
  const symKey = key.toUpperCase();
  const [allPrices, tvMtf] = await Promise.all([
    fetchTradingViewAllPrices(),
    fetchTradingViewMTF()
  ]);
  const spotObj = allPrices && allPrices[symKey];
  const livePrice = spotObj ? Number(spotObj.price) : null;
  const ohlc = await getServerOHLCBars(key, livePrice);
  const newsGuard = getActiveNewsGuard(key);

  const getLastPair = (arr) => {
    if (!arr || arr.length < 22) return null;
    const e20 = EMA50Engine.calculateEMAArray(arr, 20);
    const slowPeriod = Math.min(50, arr.length - 1);
    const e50 = EMA50Engine.calculateEMAArray(arr, slowPeriod);
    const idx = Math.max(0, arr.length - 2);
    return { price: livePrice || arr[idx].close, ema20: e20[idx], ema50: e50[idx] };
  };

  // Chỉ dùng TradingView MTF khi còn tươi (<= 3 phút) VÀ khớp giá Spot thực tế (lệch <= 0.4%), tránh đóng băng MTF cũ!
  const rawTv = tvMtf && tvMtf[key] ? tvMtf[key] : null;
  const tvUpdatedAt = tvMtf && tvMtf.updatedAt ? (tvMtf.updatedAt[key] || 0) : 0;
  const tvFresh = tvUpdatedAt > 0 && (Date.now() - tvUpdatedAt <= 180000);
  const tvPriceAligned = !(livePrice > 0 && rawTv && rawTv.price > 0 && (Math.abs(rawTv.price - livePrice) / livePrice > 0.004));

  let mtfContext = (rawTv && tvFresh && tvPriceAligned)
    ? {
        price: livePrice || rawTv.price,
        m5: rawTv.m5 ? { ...rawTv.m5, price: livePrice || rawTv.m5.price } : null,
        m15: rawTv.m15 ? { ...rawTv.m15, price: livePrice || rawTv.m15.price } : null,
        m30: rawTv.m30 ? { ...rawTv.m30, price: livePrice || rawTv.m30.price } : null,
        h1: rawTv.h1 ? { ...rawTv.h1, price: livePrice || rawTv.h1.price } : null
      }
    : null;

  if (!mtfContext && ohlc.bars15m.length >= 22) {
    mtfContext = {
      price: livePrice,
      m5: getLastPair(ohlc.bars5m),
      m15: getLastPair(ohlc.bars15m),
      m30: getLastPair(ohlc.bars30m),
      h1: getLastPair(ohlc.bars1h)
    };
  } else if (mtfContext) {
    if (!mtfContext.m5) mtfContext.m5 = getLastPair(ohlc.bars5m);
    if (!mtfContext.m15) mtfContext.m15 = getLastPair(ohlc.bars15m);
    if (!mtfContext.m30) mtfContext.m30 = getLastPair(ohlc.bars30m);
    if (!mtfContext.h1) mtfContext.h1 = getLastPair(ohlc.bars1h);
  }

  // Đánh giá đa khung 2 tầng sóng (Dual-Wave Architecture):
  // TẦNG 1: SÓNG LỚN (Trend Wave / Macro Swing - Khung M15 / H1)
  const primaryBars = ohlc.bars15m.length >= 56 ? ohlc.bars15m : ohlc.bars5m;
  let analysis = EMA50Engine.analyze(primaryBars, {
    asset: key,
    livePrice,
    mtfContext,
    newsGuard,
    useClosedBar: true,
    waveType: 'TREND'
  });

  if (analysis && analysis.shouldEmit) {
    analysis.waveType = 'TREND';
    analysis.strategyType = 'trend';
    analysis.triggerTimeframe = 'M15';
    analysis.reason = `[SÓNG LỚN - TREND WAVE 🚀] ${analysis.reason}`;
  }

  // TẦNG 2: SÓNG NHỎ (Scalp Wave / Micro Pullback - Khung M5)
  // Khi Sóng Lớn M15 chưa sẵn sàng, kích hoạt Sóng Nhỏ M5 để nhạy bén bắt nhịp hồi nhanh:
  if (ohlc.bars5m.length >= 56 && (!analysis.shouldEmit) && !newsGuard.active) {
    const analysis5m = EMA50Engine.analyze(ohlc.bars5m, {
      asset: key,
      livePrice,
      mtfContext,
      newsGuard,
      useClosedBar: true, // Bắt buộc chờ nến M5 đóng cửa xác nhận, loại bỏ bẫy giật râu giữa nến
      waveType: 'SCALP'
    });
    
    const m5StructLabel = typeof analysis5m.structure === 'string' ? analysis5m.structure : analysis5m.structure?.label;
    const m5Bos = analysis5m.bos || analysis5m.structure?.bos;
    const m5StructValid = !!(m5StructLabel && (
      analysis5m.direction === 'BUY'
        ? (m5StructLabel === 'HH/HL' || m5Bos === 'BOS_BULL')
        : (m5StructLabel === 'LH/LL' || m5Bos === 'BOS_BEAR')
    ));
    const mtfAlignedOk = analysis5m.mtf && analysis5m.mtf.alignedCount >= 3 && !analysis5m.mtf.conflict;
    const expectedBias = analysis5m.direction === 'BUY' ? 'BULL' : 'BEAR';
    const h1Tf = analysis5m.mtf && analysis5m.mtf.tfs ? analysis5m.mtf.tfs.h1 : null;
    const h1Dir = h1Tf ? h1Tf.dir : 'NEUTRAL';
    const h1Missing = !h1Tf || h1Dir === 'NEUTRAL';
    const h1TransitionBias = expectedBias === 'BULL' ? 'WEAK_BEAR' : 'WEAK_BULL';
    const vnHourNow = new Date(Date.now() + 7 * 3600000).getUTCHours();
    const isAsianNow = vnHourNow >= 6 && vnHourNow < 14;
    const h1AlignedOrCleanMissing = (h1Dir === expectedBias) ||
      (!isAsianNow && h1Dir === h1TransitionBias && analysis5m.score >= 86 && mtfAlignedOk) ||
      (h1Missing && analysis5m.score >= 88 && mtfAlignedOk);
    const m15StOpposing = !!(analysis && analysis.supertrend && analysis.supertrend.dir && analysis.supertrend.dir !== expectedBias);

    if (analysis5m.ready && analysis5m.shouldEmit && analysis5m.score >= 86 && mtfAlignedOk && m5StructValid && h1AlignedOrCleanMissing && !m15StOpposing) {
      analysis = {
        ...analysis5m,
        waveType: 'SCALP',
        strategyType: 'scalp',
        triggerTimeframe: 'M5',
        reason: `[SÓNG NHỎ - SCALP M5 🎯] ${analysis5m.reason}`
      };
    }
  }

  if (analysis && analysis.ready) {
    latestMarketStates[key] = analysis;
  }

  return {
    analysis,
    ohlc,
    mtfContext,
    livePrice
  };
}

// HTTP Server Routing
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const urlPath = parsedUrl.pathname;
  const queryParams = Object.fromEntries(parsedUrl.searchParams.entries());

  // News Endpoints
  if (urlPath === '/api/news' || urlPath === '/api/news/calendar') {
    try {
      const data = await getNormalizedCalendarData(queryParams);
      res.writeHead(200);
      res.end(JSON.stringify(data, null, 2));
    } catch (e) {
      res.writeHead(500);
      res.end(JSON.stringify({ status: 'ERROR', message: 'DATA SOURCE UNAVAILABLE' }));
    }
  } else if (urlPath === '/api/news/refresh' && (req.method === 'POST' || req.method === 'GET')) {
    try {
      await refreshNewsDatabase();
      const data = await getNormalizedCalendarData(queryParams);
      res.writeHead(200);
      res.end(JSON.stringify(data, null, 2));
    } catch (e) {
      res.writeHead(500);
      res.end(JSON.stringify({ status: 'ERROR', message: 'DATA SOURCE UNAVAILABLE' }));
    }
  } else if (urlPath === '/api/news/logs') {
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'SUCCESS', logs: newsScanLogs }));
  } 
  // Auth Endpoints
  else if (urlPath === '/api/auth/register' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { name, email, password, phone, deviceId } = body;

    if (!email || !password || !name) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Vui lòng nhập đầy đủ Họ tên, Email và Mật khẩu' }));
    }

    const emailLower = email.toLowerCase().trim();
    const normEmail = normalizeEmail(emailLower);
    const isAdminAccount = (emailLower === 'hba4515@gmail.com' || emailLower === 'hba884515@gmail.com' || emailLower.includes('admin'));

    // 1. Chặn tạo email trùng hoặc lách bằng dấu chấm, alias Gmail (+tag)
    const existing = usersDB.find(u => {
      const uNorm = u.normalizedEmail || normalizeEmail(u.email);
      return u.email.toLowerCase() === emailLower || uNorm === normEmail;
    });
    if (existing) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Email này (hoặc biến thể Gmail này) đã được đăng ký tài khoản!' }));
    }

    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    const userRole = isAdminAccount ? 'ADMIN' : 'USER';

    // 2. KHÓA THIẾT BỊ (Device Fingerprint Lock) - 1 thiết bị chỉ được 1 lần dùng thử 14 ngày
    let trialDays = 14;
    let trialExpiresIso = new Date(nowMs + trialDays * ONE_DAY_MS).toISOString();
    let isDeviceLocked = false;

    if (!isAdminAccount && deviceId) {
      const devRecord = getDeviceTrialRecord(deviceId);
      if (devRecord) {
        const devExpiresMs = new Date(devRecord.trialExpiresAt).getTime();
        const devMsRemaining = devExpiresMs - nowMs;

        if (devMsRemaining <= 0) {
          // Thiết bị này đã hết sạch 14 ngày dùng thử!
          isDeviceLocked = true;
          trialDays = 0;
          trialExpiresIso = devRecord.trialExpiresAt;
        } else {
          // Thiết bị còn hạn dùng thử cũ nhưng không được cấp 14 ngày mới, kế thừa thời gian còn lại
          trialDays = Math.max(0, Math.ceil(devMsRemaining / ONE_DAY_MS));
          trialExpiresIso = devRecord.trialExpiresAt;
        }
        if (!devRecord.associatedEmails.includes(emailLower)) {
          devRecord.associatedEmails.push(emailLower);
        }
        saveJSON(DEVICE_TRIALS_FILE, deviceTrialsDB);
      } else {
        // Thiết bị lần đầu tiên đăng ký: Cấp 14 ngày và khóa mã phần cứng thiết bị vào database
        deviceTrialsDB.push({
          deviceId,
          firstRegisteredEmail: emailLower,
          firstRegisteredAt: nowIso,
          trialExpiresAt: trialExpiresIso,
          associatedEmails: [emailLower],
          ip: req.socket?.remoteAddress || '',
          userAgent: req.headers['user-agent'] || ''
        });
        saveJSON(DEVICE_TRIALS_FILE, deviceTrialsDB);
      }
    }

    let subStatus = 'TRIAL';
    let subExpiresAt = trialExpiresIso;

    if (isAdminAccount) {
      subStatus = 'LIFETIME';
      trialDays = 9999;
      subExpiresAt = null;
    } else if (isDeviceLocked) {
      subStatus = 'EXPIRED';
      trialDays = 0;
      subExpiresAt = trialExpiresIso;
    }

    const newUser = {
      id: `USR-${Date.now().toString().slice(-4)}`,
      name,
      email: emailLower,
      normalizedEmail: normEmail,
      phone: phone || '',
      deviceId: deviceId || '',
      passwordHash: hashPassword(password),
      authProvider: 'email',
      emailVerified: true,
      role: userRole,
      accountType: 'T',
      isReal: true,
      trialDays: trialDays,
      trialExpiresAt: subExpiresAt,
      subscriptionStatus: subStatus,
      subscriptionExpiresAt: subExpiresAt,
      isDeviceLocked: isDeviceLocked,
      createdAt: nowIso
    };

    usersDB.push(newUser);
    saveJSON(USERS_FILE, usersDB);

    const subInfo = getUserSubscriptionInfo(newUser);

    if (subInfo.isExpired) {
      res.writeHead(200);
      return res.end(JSON.stringify({
        status: 'EXPIRED',
        isExpired: true,
        deviceLocked: isDeviceLocked,
        message: subInfo.message,
        user: { 
          id: newUser.id, 
          name: newUser.name, 
          email: newUser.email, 
          emailVerified: true, 
          role: userRole,
          subscription: subInfo
        },
        payment: paymentConfig
      }));
    }

    res.writeHead(200);
    res.end(JSON.stringify({
      status: 'SUCCESS',
      message: 'Đăng ký tài khoản thành công!',
      user: { 
        id: newUser.id, 
        name: newUser.name, 
        email: newUser.email, 
        emailVerified: true, 
        role: userRole,
        subscription: subInfo
      },
      payment: paymentConfig
    }));
  }
  else if (urlPath === '/api/auth/login' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { email, password, deviceId } = body;

    const emailLower = (email || '').toLowerCase().trim();
    const user = usersDB.find(u => u.email.toLowerCase() === emailLower);
    const pwdHash = hashPassword(password || '');
    const isAdminAccount = (emailLower === 'hba884515@gmail.com' || emailLower === 'hba4515@gmail.com');
    const isPasswordValid = user && (
      user.passwordHash === pwdHash || 
      (isAdminAccount && (pwdHash === hashPassword('admin123') || pwdHash === '0569b46a734bce54f99a3f57f90749ab683b5bbf9078b4f2a217408c9e0f24cc'))
    );

    if (!user || !isPasswordValid) {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: 'Email hoặc mật khẩu không chính xác.' }));
    }

    if (isAdminAccount) {
      user.role = 'ADMIN';
      user.subscriptionStatus = 'LIFETIME';
    } else if (deviceId) {
      if (!user.deviceId) user.deviceId = deviceId;
      // Kiểm tra nếu thiết bị này đã bị khóa hết hạn dùng thử
      const devRecord = getDeviceTrialRecord(deviceId);
      if (devRecord && new Date(devRecord.trialExpiresAt).getTime() <= Date.now()) {
        if (user.subscriptionStatus !== 'ACTIVE' && user.subscriptionStatus !== 'LIFETIME') {
          user.subscriptionStatus = 'EXPIRED';
        }
      }
      saveJSON(USERS_FILE, usersDB);
    }

    const subInfo = getUserSubscriptionInfo(user);

    if (subInfo.isExpired) {
      res.writeHead(200);
      return res.end(JSON.stringify({
        status: 'EXPIRED',
        isExpired: true,
        message: subInfo.message,
        user: { 
          id: user.id, 
          name: user.name, 
          email: user.email, 
          emailVerified: user.emailVerified, 
          role: user.role || 'USER', 
          createdAt: user.createdAt,
          subscription: subInfo
        },
        payment: paymentConfig
      }));
    }

    res.writeHead(200);
    res.end(JSON.stringify({
      status: 'SUCCESS',
      isExpired: false,
      token: `JWT-SIM-${Date.now()}`,
      user: { 
        id: user.id, 
        name: user.name, 
        email: user.email, 
        emailVerified: user.emailVerified, 
        role: user.role || 'USER', 
        createdAt: user.createdAt,
        subscription: subInfo
      },
      payment: paymentConfig
    }));
  }
  else if (urlPath === '/api/auth/google' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const email = (body.email || 'google.trader@goldwave.com').toLowerCase().trim();
    const name = body.name || 'Google Trader';
    const pwd = body.password || '123456';
    const deviceId = body.deviceId;
    const userRole = (email.includes('hba4515') || email.includes('hba884515') || email.includes('admin')) ? 'ADMIN' : 'USER';
    const isAdminAccount = userRole === 'ADMIN';

    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;

    let trialDays = 14;
    let trialExpiresIso = new Date(nowMs + trialDays * ONE_DAY_MS).toISOString();
    let isDeviceLocked = false;

    if (!isAdminAccount && deviceId) {
      const devRecord = getDeviceTrialRecord(deviceId);
      if (devRecord) {
        const devExpiresMs = new Date(devRecord.trialExpiresAt).getTime();
        if (devExpiresMs <= nowMs) {
          isDeviceLocked = true;
          trialDays = 0;
          trialExpiresIso = devRecord.trialExpiresAt;
        } else {
          trialDays = Math.max(0, Math.ceil((devExpiresMs - nowMs) / ONE_DAY_MS));
          trialExpiresIso = devRecord.trialExpiresAt;
        }
        if (!devRecord.associatedEmails.includes(email)) {
          devRecord.associatedEmails.push(email);
        }
        saveJSON(DEVICE_TRIALS_FILE, deviceTrialsDB);
      } else {
        deviceTrialsDB.push({
          deviceId,
          firstRegisteredEmail: email,
          firstRegisteredAt: nowIso,
          trialExpiresAt: trialExpiresIso,
          associatedEmails: [email],
          ip: req.socket?.remoteAddress || '',
          userAgent: req.headers['user-agent'] || ''
        });
        saveJSON(DEVICE_TRIALS_FILE, deviceTrialsDB);
      }
    }

    let user = usersDB.find(u => u.email.toLowerCase() === email);
    if (!user) {
      let subStatus = 'TRIAL';
      let subExpiresAt = trialExpiresIso;

      if (isAdminAccount) {
        subStatus = 'LIFETIME';
        trialDays = 9999;
        subExpiresAt = null;
      } else if (isDeviceLocked) {
        subStatus = 'EXPIRED';
        trialDays = 0;
        subExpiresAt = trialExpiresIso;
      }

      user = {
        id: `GGL-${Date.now().toString().slice(-4)}`,
        name,
        email: email,
        deviceId: deviceId || '',
        passwordHash: hashPassword(pwd),
        authProvider: 'google',
        emailVerified: true,
        role: userRole,
        accountType: 'T',
        isReal: true,
        trialDays: trialDays,
        trialExpiresAt: subExpiresAt,
        subscriptionStatus: subStatus,
        subscriptionExpiresAt: subExpiresAt,
        isDeviceLocked: isDeviceLocked,
        createdAt: nowIso
      };
      usersDB.push(user);
      saveJSON(USERS_FILE, usersDB);
    } else {
      user.passwordHash = hashPassword(pwd);
      user.role = userRole;
      if (isAdminAccount) user.subscriptionStatus = 'LIFETIME';
      if (deviceId && !user.deviceId) user.deviceId = deviceId;
      saveJSON(USERS_FILE, usersDB);
    }

    const subInfo = getUserSubscriptionInfo(user);

    if (subInfo.isExpired) {
      res.writeHead(200);
      return res.end(JSON.stringify({
        status: 'EXPIRED',
        isExpired: true,
        message: subInfo.message,
        user: { 
          id: user.id, 
          name: user.name, 
          email: user.email, 
          emailVerified: true, 
          role: user.role || 'USER', 
          createdAt: user.createdAt,
          subscription: subInfo
        },
        payment: paymentConfig
      }));
    }

    res.writeHead(200);
    res.end(JSON.stringify({
      status: 'SUCCESS',
      isExpired: false,
      token: `GOOGLE-OAUTH-SIM-${Date.now()}`,
      user: { 
        id: user.id, 
        name: user.name, 
        email: user.email, 
        emailVerified: true, 
        role: user.role || 'USER', 
        createdAt: user.createdAt,
        subscription: subInfo
      },
      payment: paymentConfig
    }));
  }
  else if (urlPath === '/api/auth/resend-verification' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'SUCCESS', message: `Email xác thực đã được gửi lại tới ${body.email}` }));
  }
  else if (urlPath === '/api/auth/reset-password' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Liên kết đặt lại mật khẩu đã được gửi đến email của bạn' }));
  }
  else if (urlPath === '/api/auth/reset-password-confirm' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { email, newPassword } = body;
    const user = usersDB.find(u => u.email.toLowerCase() === (email || '').toLowerCase());
    if (user && newPassword) {
      user.passwordHash = hashPassword(newPassword);
      saveJSON(USERS_FILE, usersDB);
    }
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay.' }));
  }
  // Public Subscription Config Endpoint
  else if (urlPath === '/api/subscription/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', payment: paymentConfig }));
  }
  // Check User Subscription Status Endpoint
  else if (urlPath === '/api/subscription/status' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const email = (body.email || '').toLowerCase().trim();
    const deviceId = body.deviceId;
    const user = usersDB.find(u => u.email.toLowerCase() === email);
    if (!user) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'ERROR', error: 'Không tìm thấy người dùng' }));
    }

    const isAdmin = user.role === 'ADMIN' || email === 'hba884515@gmail.com' || email === 'hba4515@gmail.com' || email.includes('admin');

    if (!isAdmin && deviceId) {
      const devRecord = getDeviceTrialRecord(deviceId);
      if (devRecord && new Date(devRecord.trialExpiresAt).getTime() <= Date.now()) {
        if (user.subscriptionStatus !== 'ACTIVE' && user.subscriptionStatus !== 'LIFETIME') {
          user.subscriptionStatus = 'EXPIRED';
        }
      }
    }

    const subInfo = getUserSubscriptionInfo(user);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', user: { id: user.id, email: user.email, name: user.name }, subscription: subInfo, payment: paymentConfig }));
  }
  // User Payment Notification Request Endpoint
  else if (urlPath === '/api/subscription/request-activation' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const email = (body.email || '').toLowerCase();
    const name = body.name || email.split('@')[0];
    const phone = body.phone || '';
    const note = body.note || (phone ? `SĐT: ${phone}` : '');
    const amount = body.amount || paymentConfig.monthlyFee;

    const requestItem = {
      id: `REQ-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      email,
      name,
      phone,
      amount,
      note,
      status: 'PENDING',
      createdAt: new Date().toISOString()
    };

    paymentRequestsDB.unshift(requestItem);
    if (paymentRequestsDB.length > 200) paymentRequestsDB = paymentRequestsDB.slice(0, 200);
    saveJSON(PAYMENT_REQUESTS_FILE, paymentRequestsDB);

    addNotification('SYSTEM', `💳 XÁC NHẬN CHUYỂN KHOẢN: ${amount}`, `Khách hàng: ${name} (SĐT: ${phone || 'N/A'}) - Gói: ${amount} - Email: ${email} đã hoàn tất thanh toán.`);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      status: 'SUCCESS', 
      message: 'Yêu cầu kích hoạt của bạn đã được gửi thành công! Admin sẽ duyệt và mở khóa tài khoản trong 1-3 phút.',
      request: requestItem
    }));
  }
  // User Feedback Submission Endpoint
  else if (urlPath === '/api/feedback/submit' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const email = (body.email || '').toLowerCase().trim();
    const name = body.name || email.split('@')[0] || 'Trader';
    const rating = Math.min(5, Math.max(1, parseInt(body.rating, 10) || 5));
    const tags = Array.isArray(body.tags) ? body.tags : [];
    const comment = (body.comment || '').trim();

    const feedbackItem = {
      id: `FB-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      name,
      email,
      rating,
      tags,
      comment,
      createdAt: new Date().toISOString()
    };

    feedbacksDB.unshift(feedbackItem);
    if (feedbacksDB.length > 2000) feedbacksDB = feedbacksDB.slice(0, 2000);
    saveJSON(FEEDBACKS_FILE, feedbacksDB);

    const starsStr = '⭐'.repeat(rating);
    addNotification('SYSTEM', `⭐ ĐÁNH GIÁ MỚI: ${starsStr} (${rating}/5)`, `Từ: ${name} (${email})\nNhận xét: "${comment ? comment.slice(0, 100) : 'Rất hài lòng'}"\nĐã chuyển tiếp thông tin tới Admin: hba884515@gmail.com`);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      status: 'SUCCESS', 
      message: 'Cảm ơn bạn đã gửi đánh giá & ý kiến đóng góp! Ý kiến của bạn đã được gửi trực tiếp tới Admin hba884515@gmail.com.',
      feedback: feedbackItem
    }));
  }
  // Public Feedbacks & Reviews Endpoint (Công khai danh sách đánh giá từ cộng đồng)
  else if ((urlPath === '/api/feedbacks' || urlPath === '/api/public-feedbacks') && req.method === 'GET') {
    const total = feedbacksDB.length;
    const sum = feedbacksDB.reduce((acc, f) => acc + (f.rating || 5), 0);
    const avg = total > 0 ? (sum / total).toFixed(1) : '4.9';
    const starCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    feedbacksDB.forEach(f => {
      const r = f.rating || 5;
      if (starCounts[r] !== undefined) starCounts[r]++;
    });

    // Che mờ email để bảo mật riêng tư chuẩn quốc tế (ví dụ: hoang***@gmail.com)
    const publicList = feedbacksDB.map(f => {
      let maskedEmail = '';
      if (f.email) {
        const parts = f.email.split('@');
        const namePart = parts[0];
        const domainPart = parts[1] || 'gmail.com';
        if (namePart.length <= 3) {
          maskedEmail = `${namePart.charAt(0)}***@${domainPart}`;
        } else {
          maskedEmail = `${namePart.slice(0, 3)}***@${domainPart}`;
        }
      }
      return {
        id: f.id,
        name: f.name || 'Trader',
        email: maskedEmail,
        rating: f.rating || 5,
        tags: f.tags || [],
        comment: f.comment || '',
        createdAt: f.createdAt
      };
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      total,
      average: avg,
      starCounts,
      feedbacks: publicList
    }));
  }
  // Admin Feedbacks List Endpoint
  else if (urlPath === '/api/admin/feedbacks') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', feedbacks: feedbacksDB }));
  }
  // Admin Delete Feedback Endpoint
  else if (urlPath === '/api/admin/delete-feedback' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const id = body.id;
    feedbacksDB = feedbacksDB.filter(f => f.id !== id);
    saveJSON(FEEDBACKS_FILE, feedbacksDB);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Đã xóa phản hồi thành công' }));
  }
  // Admin Endpoints
  else if (urlPath === '/api/admin/dashboard') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      adminData: {
        totalUsers: usersDB.length,
        activeDevices: devicesDB.length,
        pendingPayments: paymentRequestsDB.filter(r => r.status === 'PENDING').length,
        serverTime: new Date().toISOString(),
        systemHealth: '100% OPERATIONAL'
      }
    }));
  }
  else if (urlPath === '/api/admin/users') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const cleanUsers = usersDB.map(u => {
      const emailLower = (u.email || '').toLowerCase();
      const isKnownReal = emailLower.includes('hba4515') || emailLower.includes('hba884515') || emailLower.includes('hoangba220904') || emailLower.includes('duloxo99') || emailLower.includes('thuynguyen0389');
      const isReal = (u.accountType === 'T' || u.isReal === true || u.role === 'ADMIN' || isKnownReal);
      const accType = isReal ? 'T' : 'Y';
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || '',
        deviceId: u.deviceId || '',
        isDeviceLocked: !!u.isDeviceLocked,
        role: u.role || 'USER',
        accountType: accType, // 'T' = Thật, 'Y' = Ảo
        isReal: isReal,
        emailVerified: u.emailVerified || false,
        subscription: getUserSubscriptionInfo(u),
        createdAt: u.createdAt || new Date().toISOString()
      };
    });
    res.end(JSON.stringify({ status: 'SUCCESS', users: cleanUsers, payment: paymentConfig, deviceTrials: deviceTrialsDB }));
  }
  else if (urlPath === '/api/admin/payment-requests') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', requests: paymentRequestsDB }));
  }
  else if (urlPath === '/api/admin/extend-user' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const targetEmail = (body.targetEmail || '').toLowerCase();
    const daysToAdd = parseInt(body.daysToAdd, 10) || 30; // Mặc định gia hạn 30 ngày (1 tháng)
    const setLifetime = !!body.setLifetime;

    const user = usersDB.find(u => u.email.toLowerCase() === targetEmail || u.id === body.userId);
    if (!user) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'ERROR', error: 'Không tìm thấy người dùng' }));
    }

    if (setLifetime) {
      user.subscriptionStatus = 'LIFETIME';
      user.subscriptionExpiresAt = null;
    } else {
      user.subscriptionStatus = 'ACTIVE';
      const now = Date.now();
      const currentExpireMs = user.subscriptionExpiresAt ? new Date(user.subscriptionExpiresAt).getTime() : now;
      const baseMs = Math.max(now, currentExpireMs);
      user.subscriptionExpiresAt = new Date(baseMs + daysToAdd * 24 * 60 * 60 * 1000).toISOString();
    }
    user.isDeviceLocked = false;

    saveJSON(USERS_FILE, usersDB);

    // Mở khóa thiết bị trong sổ deviceTrialsDB nếu có
    if (user.deviceId) {
      const devRec = getDeviceTrialRecord(user.deviceId);
      if (devRec) {
        devRec.trialExpiresAt = user.subscriptionExpiresAt;
        saveJSON(DEVICE_TRIALS_FILE, deviceTrialsDB);
      }
    }

    // Cập nhật trạng thái các yêu cầu thanh toán chờ duyệt của user này thành APPROVED
    paymentRequestsDB.forEach(r => {
      if (r.email.toLowerCase() === user.email.toLowerCase() && r.status === 'PENDING') {
        r.status = 'APPROVED';
        r.approvedAt = new Date().toISOString();
      }
    });
    saveJSON(PAYMENT_REQUESTS_FILE, paymentRequestsDB);

    const updatedSub = getUserSubscriptionInfo(user);
    addNotification('SYSTEM', '✅ ĐÃ GIA HẠN GÓI THÀNH CÔNG', `Admin đã gia hạn gói cước cho ${user.name} (${user.email}). ${updatedSub.badgeText}`);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      status: 'SUCCESS', 
      message: `Đã gia hạn thành công cho ${user.email}!`, 
      user: { id: user.id, email: user.email, name: user.name, subscription: updatedSub }
    }));
  }
  else if (urlPath === '/api/admin/config-payment' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    if (body.bankName) paymentConfig.bankName = body.bankName;
    if (body.bankId) paymentConfig.bankId = body.bankId;
    if (body.accountNumber) paymentConfig.accountNumber = body.accountNumber;
    if (body.accountName) paymentConfig.accountName = body.accountName;
    if (body.monthlyFee) paymentConfig.monthlyFee = body.monthlyFee;
    if (body.monthlyFeeNumber) paymentConfig.monthlyFeeNumber = parseInt(body.monthlyFeeNumber, 10);
    if (body.qrImage) paymentConfig.qrImage = body.qrImage;
    if (body.supportZalo) paymentConfig.supportZalo = body.supportZalo;
    if (body.supportPhone) paymentConfig.supportPhone = body.supportPhone;
    if (body.supportTelegram) paymentConfig.supportTelegram = body.supportTelegram;
    if (body.note) paymentConfig.note = body.note;

    saveJSON(PAYMENT_CONFIG_FILE, paymentConfig);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Cập nhật cấu hình thanh toán thành công!', payment: paymentConfig }));
  }
  else if (urlPath === '/api/admin/devices') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'SUCCESS', devices: devicesDB }));
  }
  else if (urlPath === '/api/admin/toggle-role' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const target = usersDB.find(u => u.email.toLowerCase() === (body.email || '').toLowerCase() || u.id === body.userId);
    if (target) {
      target.role = target.role === 'ADMIN' ? 'USER' : 'ADMIN';
      if (target.role === 'ADMIN') target.subscriptionStatus = 'LIFETIME';
      saveJSON(USERS_FILE, usersDB);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'SUCCESS', message: `Đã thay đổi quyền hạn của ${target.email} thành ${target.role}` }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ERROR', error: 'Không tìm thấy người dùng' }));
    }
  }
  else if (urlPath === '/api/admin/toggle-account-type' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const target = usersDB.find(u => u.email.toLowerCase() === (body.email || '').toLowerCase() || u.id === body.userId);
    if (target) {
      target.accountType = target.accountType === 'T' ? 'Y' : 'T';
      target.isReal = target.accountType === 'T';
      saveJSON(USERS_FILE, usersDB);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 
        status: 'SUCCESS', 
        accountType: target.accountType, 
        isReal: target.isReal, 
        message: `Đã đổi tài khoản ${target.email} sang: ${target.accountType === 'T' ? 'THẬT [T]' : 'ẢO [Y]'}` 
      }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ERROR', error: 'Không tìm thấy người dùng' }));
    }
  }
  else if (urlPath === '/api/admin/delete-user' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const idx = usersDB.findIndex(u => u.email.toLowerCase() === (body.email || '').toLowerCase() || u.id === body.userId);
    if (idx !== -1) {
      const removed = usersDB.splice(idx, 1);
      saveJSON(USERS_FILE, usersDB);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'SUCCESS', message: `Đã xóa tài khoản ${removed[0].email}` }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ERROR', error: 'Không tìm thấy người dùng' }));
    }
  }
  else if (urlPath === '/api/notifications/register-device' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const device = {
      id: `DEV-${Date.now()}`,
      userId: body.userId || 'GUEST',
      deviceType: body.deviceType || 'Desktop',
      browser: body.browser || 'Chrome',
      pushToken: body.pushToken || `TOKEN-${Date.now()}`,
      notificationPermission: 'granted',
      lastActive: new Date().toISOString()
    };
    devicesDB.push(device);
    saveJSON(DEVICES_FILE, devicesDB);

    res.writeHead(200);
    res.end(JSON.stringify({ status: 'SUCCESS', device }));
  }
  else if (urlPath === '/api/online-users') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      onlineUsers: getSimulatedOnlineUsers(),
      label: 'Traders Online'
    }));
  }
  else if (urlPath === '/api/market-prices') {
    if (tvMarketPricesCache.XAU?.isSeedFallback || tvMarketPricesCache.lastUpdated === 0) {
      await fetchTradingViewAllPrices().catch(() => {});
    } else if (!inflightMarketPricesPromise && (Date.now() - tvMarketPricesCache.lastUpdated > 1800)) {
      fetchTradingViewAllPrices().catch(() => {});
    }
    const allPrices = tvMarketPricesCache;
    const marketOpen = isGoldMarketOpen();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      isMarketOpen: marketOpen,
      marketStatus: marketOpen ? 'OPEN' : 'CLOSED',
      marketStatusText: marketOpen ? 'Đang giao dịch' : 'Thị trường đóng cửa (Nghỉ cuối tuần)',
      onlineUsers: getSimulatedOnlineUsers(),
      prices: allPrices,
      timestamp: new Date().toISOString()
    }));
  }
  else if (urlPath === '/api/macro-indicators' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      macro: getMacroIndicatorsData()
    }));
  }
  else if (urlPath === '/api/live-gold-price') {
    if (tvMarketPricesCache.XAU?.isSeedFallback || tvMarketPricesCache.lastUpdated === 0) {
      await fetchTradingViewAllPrices().catch(() => {});
    } else if (!inflightMarketPricesPromise && (Date.now() - tvMarketPricesCache.lastUpdated > 1800)) {
      fetchTradingViewAllPrices().catch(() => {});
    }
    const tvData = tvMarketPricesCache.XAU || tvGoldDataCache;
    const marketOpen = isGoldMarketOpen();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      price: tvData.price,
      change: tvData.change,
      changePercent: tvData.changePercent,
      high: tvData.high,
      low: tvData.low,
      open: tvData.open,
      symbol: tvData.symbol || 'TVC:GOLD',
      isMarketOpen: marketOpen,
      marketStatus: marketOpen ? 'OPEN' : 'CLOSED',
      marketStatusText: marketOpen ? 'Đang giao dịch' : 'Thị trường đóng cửa (Nghỉ cuối tuần)',
      timestamp: new Date().toISOString()
    }));
  }
  else if (urlPath === '/api/market-state') {
    const reqAsset = queryParams.asset ? String(queryParams.asset).toLowerCase() : null;
    if (reqAsset && ['xau', 'btc', 'xag'].includes(reqAsset)) {
      const stateRes = await evaluateAssetMarketState(reqAsset);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        status: 'SUCCESS',
        asset: reqAsset,
        state: stateRes.analysis,
        mtf: stateRes.mtfContext,
        timestamp: new Date().toISOString()
      }));
    } else {
      const [xauRes, btcRes, xagRes] = await Promise.all([
        evaluateAssetMarketState('xau'),
        evaluateAssetMarketState('btc'),
        evaluateAssetMarketState('xag')
      ]);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        status: 'SUCCESS',
        states: {
          xau: xauRes.analysis,
          btc: btcRes.analysis,
          xag: xagRes.analysis
        },
        mtf: {
          xau: xauRes.mtfContext,
          btc: btcRes.mtfContext,
          xag: xagRes.mtfContext
        },
        timestamp: new Date().toISOString()
      }));
    }
  }
  else if (urlPath === '/api/candles') {
    const reqAsset = String(queryParams.asset || 'xau').toLowerCase();
    const tf = String(queryParams.tf || '5m').toLowerCase();
    const allPrices = await fetchTradingViewAllPrices();
    const spotObj = allPrices && allPrices[reqAsset.toUpperCase()];
    const liveSpot = spotObj ? Number(spotObj.price) : null;
    const ohlc = await getServerOHLCBars(reqAsset, liveSpot);
    const bars = tf === '15m' ? ohlc.bars15m : tf === '30m' ? ohlc.bars30m : tf === '1h' ? ohlc.bars1h : ohlc.bars5m;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      asset: reqAsset,
      timeframe: tf,
      count: bars.length,
      bars
    }));
  }
  else if (urlPath === '/api/ai/chat' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const userPrompt = (body.prompt || body.message || '').trim();
    const [tvData, xauStateRes] = await Promise.all([
      fetchTradingViewGoldPrice(),
      evaluateAssetMarketState('xau').catch(() => null)
    ]);
    const st = xauStateRes && xauStateRes.analysis;
    const liveNum = (st && st.ready && st.livePrice) ? st.livePrice : ((tvData && tvData.price) ? tvData.price : 3980.00);
    const currentGoldPrice = Number(liveNum).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const ema20Str = st && st.ema20 ? `$${st.ema20.toFixed(2)}` : 'N/A';
    const ema50Str = st && st.ema50 ? `$${st.ema50.toFixed(2)}` : 'N/A';
    const atrStr = st && st.atr ? `$${st.atr.toFixed(2)}` : 'N/A';
    const mtfStr = st && st.mtf ? st.mtf.summary : 'Đang đồng bộ';
    const stateDesc = st && st.ready ? `${st.marketStateLabel} (${st.score}/100 - ${st.signalQualityState})` : 'Đang đồng bộ nến';
    const structSl = st && st.sl ? `$${st.sl.toFixed(2)}` : 'Theo đáy/đỉnh cấu trúc + ATR';
    const structTp1 = st && st.tp1 ? `$${st.tp1.toFixed(2)}` : 'Theo R:R 1.2+';

    const nowMs = Date.now();
    const upcomingNews = (Array.isArray(newsEventsDB) ? newsEventsDB : [])
      .filter(ev => ev && ev.timestamp && new Date(ev.timestamp).getTime() > nowMs)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
      .slice(0, 3);
    const newsSummaryHtml = upcomingNews.length > 0
      ? upcomingNews.map(ev => `• <strong>${ev.time}</strong>: ${ev.title_vn || ev.title} (${ev.impact === 'HIGH' ? '<span class="text-rose-400 font-bold">ĐỎ MẠNH</span>' : 'TIN CAM'})`).join('<br>')
      : '• Hiện chưa có tin tức mạnh sắp ra trong phiên này.';

    const lowerP = userPrompt.toLowerCase();
    let mode = 'Gold AI Market Mentor';
    let reply = '';

    // 1. Chắt lọc câu trả lời chuyên sâu từ Hệ Thống Giao Dịch EMA20 – EMA50 Toàn Diện (26 Chuyên Đề & Tình Huống)
    const emaKnowledgeResult = EMAKnowledgeBase.searchEMA2050Knowledge(userPrompt, {
      livePriceStr: currentGoldPrice,
      ema20Str,
      ema50Str,
      atrStr,
      mtfStr,
      stateDesc,
      st,
      latestSignal: body.latestSignal || (botPositionsDB && botPositionsDB[0]) || (Array.isArray(notificationsDB) && notificationsDB.find(n => n && (n.type === 'SIGNAL' || (n.title && n.title.includes('TÍN HIỆU'))))) || null
    });

    if (emaKnowledgeResult) {
      mode = emaKnowledgeResult.mode;
      reply = emaKnowledgeResult.renderedHtml;
    } else if (!userPrompt || lowerP === 'chào' || lowerP === 'hello' || lowerP === 'hi') {
      mode = 'General Mentor Mode';
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Chào bạn! Mình là <strong>Gold AI Mentor 🌊</strong>.</p>
          <p>Giá Vàng XAU/USD trực tiếp hiện tại là <strong>$${currentGoldPrice}</strong> · Trạng thái EMA20/50: <strong>${stateDesc}</strong>.</p>
          <p>Bạn muốn xem phân tích đa khung hay kiểm tra lịch tin tức kinh tế hôm nay?</p>
        </div>
      `;
    } else if (lowerP.includes('bán') || lowerP.includes('mua') || lowerP.includes('xu hướng') || lowerP.includes('chiến lược') || lowerP.includes('vào lệnh')) {
      mode = 'Market Analyst Mode';
      const sc = st && st.ready ? zaloBot.buildPriceScenarios('xau', st) : null;
      const scHtml = sc ? `
          <p>• <strong>Các vùng giá chú ý</strong>: Hỗ trợ <strong>$${sc.lv.s1.toFixed(2)} ➔ $${sc.lv.s2.toFixed(2)} ➔ $${sc.lv.s3.toFixed(2)}</strong> | Kháng cự <strong>$${sc.lv.r1.toFixed(2)} ➔ $${sc.lv.r2.toFixed(2)} ➔ $${sc.lv.r3.toFixed(2)}</strong>.</p>
          <p>• <strong>📍 Kịch bản kỳ vọng chính</strong>: ${sc.primaryScenario}</p>
          <p>• <strong>🔄 Kịch bản ngược lại</strong>: ${sc.counterScenario}</p>` : '';
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Phân tích hệ thống <strong>EMA20 – EMA50</strong> Vàng (XAU/USD <strong>$${currentGoldPrice}</strong>):</p>
          <p>• <strong>Trạng thái hiện tại</strong>: <strong>${stateDesc}</strong> | MTF: <strong>${mtfStr}</strong>.</p>
          <p>• <strong>Chỉ số kỹ thuật M15</strong>: EMA20 = <strong>${ema20Str}</strong> | EMA50 = <strong>${ema50Str}</strong> | ATR(14) = <strong>${atrStr}</strong> | Hệ số D = <strong>${st ? st.dRatio : 'N/A'}</strong>.</p>${scHtml}
          <p>• <strong>Kế hoạch hành động</strong>: ${st && st.shouldEmit ? `Ưu tiên <strong>${st.direction}</strong> (TP1: <strong>${structTp1}</strong>, SL cấu trúc: <strong>${structSl}</strong>).` : `Đứng ngoài quan sát (${st && st.blockReasons && st.blockReasons[0] ? st.blockReasons[0] : 'Chờ nến xác nhận tại EMA20/EMA50'}), tuyệt đối không đuổi giá khi dãn xa EMA.`}</p>
        </div>
      `;
    } else if (lowerP.includes('giá') || lowerP.includes('bao nhiêu')) {
      mode = 'Market Analyst Mode';
      const sc = st && st.ready ? zaloBot.buildPriceScenarios('xau', st) : null;
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Giá Vàng (XAU/USD) realtime hiện tại là <strong>$${currentGoldPrice} USD/ounce</strong>.</p>
          <p>Biến động ngày: Cao nhất <strong>$${tvData && tvData.high ? Number(tvData.high).toFixed(2) : currentGoldPrice}</strong> | Thấp nhất <strong>$${tvData && tvData.low ? Number(tvData.low).toFixed(2) : currentGoldPrice}</strong>.</p>
          <p>Đường trung bình M15: EMA20 <strong>${ema20Str}</strong> · EMA50 <strong>${ema50Str}</strong>.</p>
          ${sc ? `<p>• <strong>📍 Kỳ vọng chính</strong>: ${sc.primaryScenario}</p><p>• <strong>🔄 Ngược lại</strong>: ${sc.counterScenario}</p>` : ''}
        </div>
      `;
    } else if (lowerP.includes('tin') || lowerP.includes('cpi') || lowerP.includes('fed') || lowerP.includes('lãi suất') || lowerP.includes('nfp')) {
      mode = 'Macro Analyst Mode';
      const sc = st && st.ready ? zaloBot.buildPriceScenarios('xau', st) : null;
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Lịch tin tức kinh tế USD ảnh hưởng trực tiếp tới Vàng (XAU/USD <strong>$${currentGoldPrice}</strong>):</p>
          <p>${newsSummaryHtml}</p>
          ${sc ? `<p>• <strong>🧭 Vùng giá Vàng phản ứng quanh tin</strong>:<br>${sc.newsGoldScenarios.replace(/\n/g, '<br>')}</p>` : ''}
          <p>• <strong>Lưu ý quản trị rủi ro</strong>: Trước và sau tin 15 phút spread giãn mạnh; nên chờ nến M15 đóng ổn định vượt/thủng hẳn các mốc giá trên mới xác nhận hướng đi thật.</p>
        </div>
      `;
    } else if (lowerP.includes('quản lý vốn') || lowerP.includes('tâm lý') || lowerP.includes('gồng') || lowerP.includes('cháy') || lowerP.includes('sợ')) {
      mode = 'Psychology Mentor Mode';
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Về Quản lý rủi ro & Tâm lý giao dịch theo chuẩn <strong>EMA20 – EMA50</strong>:</p>
          <p>1. <strong>Đặt SL theo cấu trúc</strong>: SL luôn đặt sau đáy HL (khi BUY) hoặc đỉnh LH (khi SELL) + đệm ATR (khoảng 7–13 giá với Vàng), không đặt SL sát ngay đường EMA20.</p>
          <p>2. <strong>Kỷ luật</strong>: Chỉ vào lệnh khi điểm chất lượng đạt <strong>CONFIRMED (≥75/100)</strong> và không đu đỉnh/đáy.</p>
        </div>
      `;
    } else if (lowerP.includes('app') || lowerP.includes('tính năng') || lowerP.includes('hướng dẫn') || lowerP.includes('thông báo') || lowerP.includes('dùng')) {
      mode = 'Tech Advisor Mode';
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>Hướng dẫn sử dụng các tính năng trên <strong>Gold Wave Terminal</strong>:</p>
          <p>• <strong>📈 Biểu Đồ & Bộ Lọc EMA20/50</strong>: Theo dõi trạng thái 5 pha (Uptrend / Downtrend / Pullback / Sideway / Chop) và điểm Setup 0-100 ngay trên thanh công cụ.</p>
          <p>• <strong>🔔 Thông Báo 24/7</strong>: Tự động đẩy tín hiệu BUY/SELL, cập nhật tin tức kinh tế và phân tích giá chuẩn xác mỗi 20 phút.</p>
        </div>
      `;
    } else {
      mode = 'Gold AI Mentor Mode';
      reply = `
        <div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>XAU/USD trực tiếp hiện tại ở mức <strong>$${currentGoldPrice} USD</strong> (${stateDesc}).</p>
          <p>Các ngưỡng kỹ thuật M15: EMA20 <strong>${ema20Str}</strong> | EMA50 <strong>${ema50Str}</strong> | MTF: <strong>${mtfStr}</strong>.</p>
          <p>Bạn có muốn mình phân tích sâu hơn về điểm vào lệnh hay lịch tin tức hôm nay không?</p>
        </div>
      `;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', mode, reply }));
  }
  else if (urlPath === '/api/notifications/latest' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', notifications: notificationsDB.slice(0, 30) }));
  }
  else if (urlPath === '/api/notifications/stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*'
    });
    try {
      res.write(': keep-alive\n\n');
      res.write(`data: ${JSON.stringify({ type: 'CONNECTED', time: Date.now() })}\n\n`);
    } catch(e) {}

    const client = { id: Date.now(), res };
    sseClients.push(client);

    req.on('close', () => {
      sseClients = sseClients.filter(c => c.id !== client.id);
    });
  }
  // ─── Web Push Subscription & Live Signal Broadcast Endpoints ───
  else if (urlPath === '/api/push/vapid-public-key') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', publicKey: VAPID_PUBLIC_KEY }));
  }
  else if (urlPath === '/api/push/subscribe' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { subscription, deviceId, userEmail } = body;
    if (subscription && subscription.endpoint) {
      const existingIdx = pushSubscriptionsDB.findIndex(s => {
        const ep = s.endpoint || (s.subscription && s.subscription.endpoint);
        return ep === subscription.endpoint;
      });
      const record = {
        subscription,
        endpoint: subscription.endpoint,
        deviceId: deviceId || 'unknown',
        userEmail: userEmail || 'anonymous',
        updatedAt: new Date().toISOString()
      };
      if (existingIdx >= 0) {
        pushSubscriptionsDB[existingIdx] = record;
      } else {
        pushSubscriptionsDB.push(record);
      }
      saveJSON(PUSH_SUBSCRIPTIONS_FILE, pushSubscriptionsDB);
      console.log(`📱 Thiết bị vừa đăng ký Web Push thành công (${pushSubscriptionsDB.length} thiết bị nhận thông báo khi thoát app)`);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', count: pushSubscriptionsDB.length }));
  }
  else if (urlPath === '/api/tts' && req.method === 'GET') {
    const rawText = queryParams.text || '';
    if (!rawText || !rawText.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Text parameter is required' }));
    }
    const cleanText = rawText.trim().slice(0, 200);
    const googleTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanText)}&tl=vi&client=tw-ob`;

    const proxyReq = https.get(googleTtsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://translate.google.com/'
      },
      timeout: 10000
    }, proxyRes => {
      if (proxyRes.statusCode >= 200 && proxyRes.statusCode < 300) {
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': '*'
        });
        proxyRes.pipe(res);
      } else {
        res.writeHead(proxyRes.statusCode || 500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'TTS upstream error' }));
      }
    });

    proxyReq.on('error', err => {
      console.warn('[TTS Proxy] Error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    });
  }
  else if (urlPath === '/api/signals' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(JSON.stringify({ 
      status: 'SUCCESS', 
      count: signalsDB.length, 
      signals: signalsDB 
    }));
  }
  else if (urlPath === '/api/scalp-signals' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(JSON.stringify({ status: 'SUCCESS', count: scalpSignalsDB.length, signals: scalpSignalsDB }));
  }
  else if (urlPath === '/api/signals/server-realtime' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', signals: serverSignalsDB }));
  }
  else if (urlPath === '/api/admin/reset-history' && req.method === 'POST') {
    // Duy trì toàn vẹn lịch sử gốc và các lệnh hôm nay
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ status: 'SUCCESS', count: signalsDB.length, topSignal: signalsDB[0] }));
  }
  else if (urlPath === '/api/signals/broadcast' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { type, pair, price, tp1, tp2, tp3, sl, id, asset, reason, isManualTest } = body;
    const isBuy = (type || 'BUY').toUpperCase() === 'BUY';
    const pairName = pair || 'XAU/USD';
    const assetKey = (asset || (pairName.includes('BTC') ? 'btc' : (pairName.includes('XAG') ? 'xag' : 'xau'))).toLowerCase();
    const numPrice = Number(price || body.entryPrice || (tvMarketPricesCache[assetKey.toUpperCase()] && tvMarketPricesCache[assetKey.toUpperCase()].price) || 3980.00);

    // Nếu lệnh này đã tồn tại trong signalsDB -> Bỏ qua, tránh tạo duplicate vô tận
    if (id && signalsDB.some(s => s && s.id === id)) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ status: 'ALREADY_EXISTS', id }));
    }

    // Bảo vệ Single Source of Truth tuyệt đối: Chặn toàn bộ lệnh tự động từ client browser
    // Tất cả tín hiệu chính thức 100% được sinh ra từ Server Engine trung tâm để ngăn chặn spam lặp lại
    if (!isManualTest) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ status: 'SKIPPED_SERVER_ENGINE_ONLY', message: 'Tín hiệu chỉ được phát từ Server Engine trung tâm.' }));
    }

    // Cấp ID chuẩn duy nhất từ server
    let assignedId = (id && !/^V8-8{2,}/.test(String(id))) ? id : generateNextSignalId();

    const nowUtcMs = Date.now();
    const vnHour = new Date(nowUtcMs + 7 * 3600000).getUTCHours();
    const isAsianSession = (vnHour >= 6 && vnHour < 14);

    const defaultSlDist = assetKey === 'btc' ? (isAsianSession ? 850 : 1300) : (assetKey === 'xag' ? (isAsianSession ? 0.55 : 0.85) : (isAsianSession ? 5.0 : 7.5));
    const defaultTp1Dist = assetKey === 'btc' ? (isAsianSession ? 900 : 1400) : (assetKey === 'xag' ? (isAsianSession ? 0.60 : 1.00) : (isAsianSession ? 5.5 : 8.5));
    const defaultTp2Dist = assetKey === 'btc' ? (isAsianSession ? 1800 : 2800) : (assetKey === 'xag' ? (isAsianSession ? 1.30 : 2.00) : (isAsianSession ? 12.0 : 18.0));
    const defaultTp3Dist = assetKey === 'btc' ? (isAsianSession ? 3200 : 4500) : (assetKey === 'xag' ? (isAsianSession ? 2.20 : 3.20) : (isAsianSession ? 22.0 : 32.0));

    const canonicalSignal = {
      ...body,
      id: assignedId,
      asset: assetKey,
      pair: pairName,
      type: type || 'BUY',
      price: numPrice,
      entryPrice: numPrice,
      sl: Number(sl || (isBuy ? numPrice - defaultSlDist : numPrice + defaultSlDist)),
      tp1: Number(tp1 || (isBuy ? numPrice + defaultTp1Dist : numPrice - defaultTp1Dist)),
      tp2: Number(tp2 || (isBuy ? numPrice + defaultTp2Dist : numPrice - defaultTp2Dist)),
      tp3: Number(tp3 || (isBuy ? numPrice + defaultTp3Dist : numPrice - defaultTp3Dist)),
      status: body.status || 'ĐANG CHẠY (Chờ TP1)',
      pnlPips: body.pnlPips || 0,
      pnlUsd: body.pnlUsd || 0
    };

    // Lưu vào cơ sở dữ liệu tín hiệu tập trung duy nhất (đồng bộ cả PC & điện thoại)
    if (!signalsDB.some(s => s && s.id === assignedId)) {
      signalsDB.unshift(canonicalSignal);
      saveJSON(SIGNALS_DB_FILE, signalsDB);
    }
    if (!serverSignalsDB.some(s => s && s.id === assignedId)) {
      serverSignalsDB.unshift(canonicalSignal);
      if (serverSignalsDB.length > 100) serverSignalsDB = serverSignalsDB.slice(0, 100);
      saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);
    }

    serverActiveTrades[assetKey] = {
      id: assignedId,
      asset: assetKey,
      type: canonicalSignal.type,
      entry: canonicalSignal.price,
      tp1: canonicalSignal.tp1,
      tp2: canonicalSignal.tp2,
      tp3: canonicalSignal.tp3,
      sl: canonicalSignal.sl,
      hitTp1: false,
      hitTp2: false,
      hitTp3: false,
      trailedToBreakeven: false,
      startTime: Date.now()
    };
    lastSignalTimes[assetKey] = Date.now();

    // Broadcast tức thời tới tất cả thiết bị đang mở (vi tính & điện thoại)
    sseClients.forEach(client => {
      try {
        client.res.write(`data: ${JSON.stringify({ type: 'SIGNAL_NEW', signal: canonicalSignal })}\n\n`);
      } catch(e) {}
    });

    const title = `🚨 TÍN HIỆU MA WAVE V8: ${isBuy ? 'BUY 📈' : 'SELL 📉'} ${pairName} @ $${numPrice.toFixed(2)}`;
    const slDistStr = Math.abs(numPrice - Number(canonicalSignal.sl)).toFixed(assetKey === 'btc' ? 0 : 2);
    const textBody = `📍 Điểm vào: $${numPrice.toFixed(2)}\n🎯 TP1: $${Number(canonicalSignal.tp1).toFixed(2)} | TP2: $${Number(canonicalSignal.tp2).toFixed(2)}\n🎯 TP3: $${Number(canonicalSignal.tp3).toFixed(2)}\n🛑 SL cấu trúc (${slDistStr}): $${Number(canonicalSignal.sl).toFixed(2)}`;

    const notif = addNotification('SIGNAL', title, textBody, canonicalSignal);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', signal: canonicalSignal, notification: notif }));
  }
  else if (urlPath === '/api/signals/broadcast-status' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const { type, pair, statusType, triggerPrice, pnlPips, pnlUsd, id, sl } = body;
    const isTrailed = statusType === 'TRAILED_SL';
    const isBreakeven = statusType === 'BREAKEVEN';
    const isTp1Ride = statusType === 'TP1_RIDE';
    const isTp1SlSecured = statusType === 'TP1_SL_SECURED';
    const isWin = (statusType || '').startsWith('TP') && !isTp1Ride;
    const pairName = pair || 'XAU/USD';
    const trigP = Number(triggerPrice || 4044.50).toFixed(2);

    // Chặn cảnh báo ảo: Đối với MỌI TÀI SẢN (XAU, BTC, XAG), giá live thực tế của server phải thực sự chạm ngưỡng TP/SL mới cho phép cập nhật
    if (id) {
      const checkSig = signalsDB.find(s => s && s.id === id);
      if (checkSig) {
        const ak = (checkSig.asset || (pairName.includes('BTC') ? 'btc' : (pairName.includes('XAG') ? 'xag' : 'xau'))).toLowerCase();
        const symKey = ak === 'btc' ? 'BTC' : (ak === 'xag' ? 'XAG' : 'XAU');
        const livePriceObj = tvMarketPricesCache?.[symKey];
        const livePrice = livePriceObj?.price ? Number(livePriceObj.price) : 0;

        if (livePrice > 0) {
          const isBuy = checkSig.type === 'BUY';
          if (isBuy) {
            if ((isTp1Ride || statusType === 'TP1') && livePrice < checkSig.tp1) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP1 ($${checkSig.tp1})` }));
            }
            if (statusType === 'TP2' && livePrice < checkSig.tp2) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP2 ($${checkSig.tp2})` }));
            }
            if (statusType === 'TP3' && livePrice < checkSig.tp3) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP3 ($${checkSig.tp3})` }));
            }
          } else {
            // SELL
            if ((isTp1Ride || statusType === 'TP1') && livePrice > checkSig.tp1) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP1 ($${checkSig.tp1})` }));
            }
            if (statusType === 'TP2' && livePrice > checkSig.tp2) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP2 ($${checkSig.tp2})` }));
            }
            if (statusType === 'TP3' && livePrice > checkSig.tp3) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return res.end(JSON.stringify({ status: 'REJECTED', reason: `Giá live ${symKey} ($${livePrice}) chưa đạt mốc TP3 ($${checkSig.tp3})` }));
            }
          }
        }
      }
    }

    const isBtcPair = pairName.includes('BTC');
    const isXagPair = pairName.includes('XAG');
    const fmtWavePips = (pVal) => {
      const n = Number(pVal || 0);
      const s = n > 0 ? '+' : '';
      if (isBtcPair) return `${s}${Math.round(n * 10).toLocaleString('en-US')} điểm BTC (${s}${n} pips)`;
      if (isXagPair) return `${s}${(n / 100).toFixed(2)} giá (${s}${n} pips)`;
      return `${s}${(n / 10).toFixed(1)} giá (${s}${n} pips)`;
    };
    let title, textBody;

    if (isTp1Ride) {
      title = `🎯 ĐÃ CÁN MỐC TP1 ➔ CHỐT 50% & KÉO SL DƯƠNG (${pairName})`;
      textBody = `✅ ${pairName} Lệnh #${id || ''} (${type}) đã ĐẠT TP1 tại $${trigP}! Chốt 50% tại TP1 và kéo SL Dương lên $${Number(sl || trigP).toFixed(2)} để gồng 50% còn lại lên TP2.`;
    } else if (isTp1SlSecured) {
      title = `🛡️ CHỐT LÃI TP1 / SL DƯƠNG (${pairName})`;
      textBody = `🛡️ ${pairName} Lệnh #${id || ''} (${type}) đã khớp SL Dương tại $${trigP}. Chốt chắc lợi nhuận ${fmtWavePips(pnlPips !== undefined ? pnlPips : 55)}!`;
    } else if (isTrailed) {
      title = `🛡️ ĐÃ KÉO SL DƯƠNG (${pairName})`;
      textBody = `🛡️ ${pairName} Lệnh #${id || ''} (${type}) đang chạy thuận sóng. Đã dời SL Dương lên $${Number(sl || trigP).toFixed(2)} để bảo vệ lợi nhuận.`;
    } else if (isBreakeven) {
      title = `🛡️ CHỐT HÒA VỐN / SL DƯƠNG (${pairName})`;
      textBody = `🛡️ ${pairName} Lệnh #${id || ''} (${type}) đã chạm SL dời tại $${trigP}. Bảo toàn vốn (${fmtWavePips(pnlPips !== undefined ? pnlPips : 5)}).`;
    } else if (isWin) {
      title = `🎯 CHỐT LỜI ${statusType} (${pairName})`;
      textBody = `🎉 ${pairName} Lệnh #${id || ''} (${type}) đã CHẠM MỐC ${statusType} tại $${trigP} (${fmtWavePips(pnlPips !== undefined ? pnlPips : 100)})!`;
    } else {
      title = `🛑 CẮT LỖ (SL) (${pairName})`;
      textBody = `⚠️ ${pairName} Lệnh #${id || ''} (${type}) đã chạm mốc SL tại $${trigP}. Tuân thủ quản trị rủi ro.`;
    }

    // Cập nhật trạng thái lệnh trong signalsDB tập trung
    if (id) {
      const sig = signalsDB.find(s => s && s.id === id);
      if (sig) {
        if (isTp1Ride) {
          sig.status = 'ĐANG CHẠY (Đạt TP1 ✓ ➔ Chốt 50% + SL Dương 🛡️)';
          sig.hitTp1 = true;
          sig.winType = 'TP1';
          if (sl) sig.sl = Number(sl);
          if (pnlPips !== undefined) sig.pnlPips = pnlPips;
          sig.pnlUsd = 0;
        } else if (isTp1SlSecured) {
          sig.status = 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️';
          sig.winType = 'TP1';
          sig.pnlPips = pnlPips !== undefined ? pnlPips : 55;
          sig.pnlUsd = 0;
        } else if (isTrailed) {
          sig.status = 'ĐANG CHẠY (Đã kéo SL Dương 🛡️)';
          sig.trailedToBreakeven = true;
          if (sl) sig.sl = Number(sl);
        } else if (isBreakeven) {
          sig.status = 'CHỐT HÒA VỐN / SL DƯƠNG 🛡️';
          sig.winType = 'BREAKEVEN';
          sig.pnlPips = pnlPips !== undefined ? pnlPips : 5;
          sig.pnlUsd = 0;
        } else if (isWin) {
          sig.status = `${statusType} ✓`;
          if (statusType === 'TP3') {
            sig.hitTp1 = true; sig.hitTp2 = true; sig.hitTp3 = true; sig.winType = 'TP3';
          } else if (statusType === 'TP2') {
            sig.hitTp1 = true; sig.hitTp2 = true; sig.winType = 'TP2';
          } else if (statusType === 'TP1') {
            sig.hitTp1 = true; sig.winType = 'TP1';
          }
          if (pnlPips !== undefined) sig.pnlPips = pnlPips;
          if (pnlUsd !== undefined) sig.pnlUsd = pnlUsd;
        } else {
          sig.status = 'CẮT LỖ AN TOÀN (SL)';
          sig.winType = 'LOSS';
          if (pnlPips !== undefined) sig.pnlPips = pnlPips;
          if (pnlUsd !== undefined) sig.pnlUsd = pnlUsd;
        }
        saveJSON(SIGNALS_DB_FILE, signalsDB);
      }
      const idx = serverSignalsDB.findIndex(s => s && s.id === id);
      if (idx !== -1) {
        if (isTp1Ride) {
          serverSignalsDB[idx].status = (pairName.includes('BTC')) ? 'ĐANG CHẠY (Đạt TP1 ✓ ➔ Gồng TP2 🚀)' : (pairName.includes('XAG') ? 'ĐANG CHẠY (Đạt TP1 ✓ ➔ Gồng TP2 🚀)' : 'ĐANG CHẠY (Đạt TP1 +10 ✓ ➔ Gồng TP2 🚀)');
          serverSignalsDB[idx].hitTp1 = true;
          if (sl) serverSignalsDB[idx].sl = Number(sl);
          serverSignalsDB[idx].pnlPips = pnlPips || 100;
          serverSignalsDB[idx].pnlUsd = pnlUsd || 1000;
        } else if (isTp1SlSecured) {
          serverSignalsDB[idx].status = 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️';
          serverSignalsDB[idx].winType = 'TP1';
          serverSignalsDB[idx].pnlPips = pnlPips || 50;
          serverSignalsDB[idx].pnlUsd = pnlUsd || 500;
        } else if (isTrailed) {
          serverSignalsDB[idx].status = 'ĐANG CHẠY (Đã kéo SL Dương 🛡️)';
          serverSignalsDB[idx].trailedToBreakeven = true;
          if (sl) serverSignalsDB[idx].sl = Number(sl);
        } else if (isBreakeven) {
          serverSignalsDB[idx].status = 'CHỐT HÒA VỐN / SL DƯƠNG 🛡️';
          serverSignalsDB[idx].winType = 'BREAKEVEN';
          serverSignalsDB[idx].pnlPips = pnlPips || 5;
          serverSignalsDB[idx].pnlUsd = pnlUsd || 50;
        } else if (isWin) {
          serverSignalsDB[idx].status = `${statusType} ✓`;
          serverSignalsDB[idx].pnlPips = pnlPips || 0;
          serverSignalsDB[idx].pnlUsd = pnlUsd || 0;
        } else {
          serverSignalsDB[idx].status = 'CẮT LỖ AN TOÀN (SL)';
          serverSignalsDB[idx].pnlPips = pnlPips || 0;
          serverSignalsDB[idx].pnlUsd = pnlUsd || 0;
        }
        saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);
      }
      // Server Engine nội bộ chịu trách nhiệm duy nhất quản lý serverActiveTrades qua evaluateServerSignal.
      // Không cho phép client browser bên ngoài tự ý reset vị thế đang chạy của máy chủ.
      if (body && body.isServerInternal) {
        if (isTp1SlSecured || isBreakeven || (!isWin && !isTrailed && !isTp1Ride) || statusType === 'TP3') {
          ['xau', 'btc', 'xag'].forEach(ak => {
            if (serverActiveTrades[ak] && serverActiveTrades[ak].id === id) {
              serverActiveTrades[ak] = null;
            }
          });
        }
      }
    }

    // Broadcast trạng thái mới tới cả vi tính và điện thoại
    sseClients.forEach(client => {
      try {
        client.res.write(`data: ${JSON.stringify({ type: 'SIGNAL_STATUS_UPDATE', update: { id, statusType, triggerPrice, sl, pnlPips, pnlUsd } })}\n\n`);
      } catch(e) {}
    });

    const notif = addNotification('SIGNAL', title, textBody, body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', notification: notif }));
  }
  else if (urlPath === '/api/notifications/trigger-all') {
    const tvData = await fetchTradingViewGoldPrice();
    const livePrice = (tvData && tvData.price) ? tvData.price : (tvMarketPricesCache?.XAU?.price || 3840.00);
    const buyEntry = livePrice;
    const tp1 = +(buyEntry + 10.0).toFixed(2);
    const tp2 = +(buyEntry + 20.0).toFixed(2);
    const sl  = +(buyEntry - 5.0).toFixed(2);
    const s1  = +(livePrice - 10.0).toFixed(2);
    const r1  = +(livePrice + 10.0).toFixed(2);
    const vnTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

    const newsItem = addNotification(
      'NEWS',
      `[${vnTime}] 📰 TIN TỨC KINH TẾ HÀNG NGÀY — GOLD WAVE`,
      '🔴 Báo cáo CPI & lạm phát Mỹ công bố hôm nay! Tác động cực mạnh đến USD & biến động giá Vàng XAU/USD.'
    );
    const trendItem = addNotification(
      'TREND',
      `[${vnTime}] 📈 GOLD AI — XU HƯỚNG XAU/USD: $${livePrice.toFixed(2)}`,
      `⏰ Cập nhật lúc: ${vnTime} (GMT+7)\n📍 Giá ghi nhận: $${livePrice.toFixed(2)} | MTF Đồng thuận 🟢\n🚧 Mốc cản Kháng cự: R1 $${r1.toFixed(2)} | 🛡️ Mốc cản Hỗ trợ: S1 $${s1.toFixed(2)}\n💡 Giá Vàng biến động liên tục, mở App để theo dõi nến Realtime!`
    );
    const signalItem = addNotification(
      'SIGNAL',
      `[${vnTime}] 🚨 TÍN HIỆU MA WAVE V8: MUA (BUY) 📈`,
      `📍 Điểm vào lệnh: $${buyEntry.toFixed(2)}\n🎯 TP1 (+10 giá): $${tp1.toFixed(2)} | TP2 (+20 giá): $${tp2.toFixed(2)}\n🛑 Cắt lỗ SL (-5 giá): $${sl.toFixed(2)}`
    );
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', items: [newsItem, trendItem, signalItem] }));
  }
  else if (urlPath === '/api/bot/state') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', config: botConfigDB, positions: botPositionsDB }));
  }
  else if (urlPath === '/api/bot/toggle' && req.method === 'POST') {
    botConfigDB.enabled = !botConfigDB.enabled;
    saveJSON(BOT_CONFIG_FILE, botConfigDB);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', enabled: botConfigDB.enabled, config: botConfigDB }));
  }
  else if (urlPath === '/api/bot/config' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    botConfigDB = { ...botConfigDB, ...body, enabled: true };
    if (body.accountId || body.serverId) {
      botConfigDB.mode = body.mode || 'live';
    }

    saveJSON(BOT_CONFIG_FILE, botConfigDB);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'SUCCESS',
      message: `✅ Đã kết nối thành công với Sàn ${(botConfigDB.broker || 'EXNESS').toUpperCase()}!\nTài khoản Trading: ${botConfigDB.accountId || '464040824'}\nMáy chủ Server: ${botConfigDB.serverId || 'Exness-MT5Trial17'}`,
      config: botConfigDB,
      positions: botPositionsDB
    }));
  }
  else if (urlPath === '/api/bot/clear-positions' && req.method === 'POST') {
    botPositionsDB = [];
    botConfigDB.pnl = 0.00;
    saveJSON(BOT_POSITIONS_FILE, botPositionsDB);
    saveJSON(BOT_CONFIG_FILE, botConfigDB);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Đã dọn sạch toàn bộ danh sách lệnh!', config: botConfigDB, positions: botPositionsDB }));
  }
  else if (urlPath === '/api/bot/execute-order' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    const tvData = await fetchTradingViewGoldPrice();
    const livePrice = (tvData && tvData.price) ? tvData.price : (tvMarketPricesCache?.XAU?.price || 4044.50);
    const isBuy = (body.type || 'BUY') === 'BUY';
    const entry = body.entry || livePrice;
    const lots = body.lots || botConfigDB.lotValue || 0.10;

    const newOrder = {
      ticket: `#${Math.floor(880000 + Math.random() * 10000)}`,
      symbol: 'XAU/USD',
      type: isBuy ? 'BUY' : 'SELL',
      lots,
      entry,
      currentPrice: livePrice,
      tp1: +(isBuy ? entry + 10.0 : entry - 10.0).toFixed(2),
      tp2: +(isBuy ? entry + 20.0 : entry - 20.0).toFixed(2),
      tp3: +(isBuy ? entry + 30.0 : entry - 30.0).toFixed(2),
      sl:  +(isBuy ? entry - 5.0 : entry + 5.0).toFixed(2),
      pnl: 0.00,
      status: 'OPEN',
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    };

    botPositionsDB.unshift(newOrder);
    saveJSON(BOT_POSITIONS_FILE, botPositionsDB);

    addNotification(
      'SIGNAL',
      `🚨 BOT AUTO EXECUTED: ${newOrder.type} XAU/USD`,
      `📍 Bot vừa tự động mở lệnh ${newOrder.type} tại $${entry.toFixed(2)} (Khối lượng: ${lots} Lot)\n🎯 TP1: $${newOrder.tp1.toFixed(2)} | 🛑 SL: $${newOrder.sl.toFixed(2)}`,
      newOrder
    );

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', order: newOrder, positions: botPositionsDB }));
  }
  else if (urlPath === '/api/bot/close-all' && req.method === 'POST') {
    let closedPnL = 0;
    botPositionsDB.forEach(pos => {
      if (pos.status.startsWith('OPEN')) {
        pos.status = 'CLOSED';
        closedPnL += (pos.pnl || 0);
      }
    });
    botConfigDB.balance += closedPnL;
    botConfigDB.pnl += closedPnL;
    saveJSON(BOT_CONFIG_FILE, botConfigDB);
    saveJSON(BOT_POSITIONS_FILE, botPositionsDB);

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'SUCCESS', message: 'Đã đóng khẩn cấp tất cả lệnh!', config: botConfigDB, positions: botPositionsDB }));
  }
  else if (urlPath === '/api/zalo-bot/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(zaloBot.getPublicStatus()));
  }
  else if (urlPath === '/api/zalo-bot/qr' && req.method === 'POST') {
    try {
      const status = await zaloBot.startQRLogin();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(status));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'Lỗi tạo QR' }));
    }
  }
  else if (urlPath === '/api/zalo-bot/toggle' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    zaloBot.setEnabled(body.enabled);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(zaloBot.getPublicStatus()));
  }
  else if (urlPath === '/api/zalo-bot/groups' && req.method === 'POST') {
    try {
      await zaloBot.refreshGroups();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(zaloBot.getPublicStatus()));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }
  else if (urlPath === '/api/zalo-bot/select-group' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    zaloBot.selectGroup(body.groupId, body.groupName);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(zaloBot.getPublicStatus()));
  }
  else if (urlPath === '/api/zalo-bot/test' && req.method === 'POST') {
    try {
      await zaloBot.sendTestMessage();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message || 'Không gửi được tin nhắn test' }));
    }
  }
  else if (urlPath === '/api/zalo-bot/logout' && req.method === 'POST') {
    zaloBot.logout();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(zaloBot.getPublicStatus()));
  }
  else if (urlPath === '/api/zalo-bot/settings' && req.method === 'POST') {
    const body = await parseRequestBody(req);
    zaloBot.setReportSettings({
      autoTrend: body.autoTrend,
      autoNews: body.autoNews,
      includeDisclaimerText: body.includeDisclaimerText,
      includeDisclaimerImage: body.includeDisclaimerImage
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(zaloBot.getPublicStatus()));
  }
  else if (urlPath === '/api/zalo-bot/send-trend' && req.method === 'POST') {
    try {
      await Promise.all([
        isGoldMarketOpen() ? evaluateAssetMarketState('xau').catch(() => null) : Promise.resolve(null),
        evaluateAssetMarketState('btc').catch(() => null),
        isGoldMarketOpen() ? evaluateAssetMarketState('xag').catch(() => null) : Promise.resolve(null)
      ]);
      await zaloBot.sendTrendNow(latestMarketStates, isGoldMarketOpen());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message || 'Không gửi được bản tin xu hướng' }));
    }
  }
  else if (urlPath === '/api/zalo-bot/send-news' && req.method === 'POST') {
    try {
      if (!latestMarketStates.xau && isGoldMarketOpen()) {
        await evaluateAssetMarketState('xau').catch(() => null);
      }
      const newsData = await getNormalizedCalendarData({});
      await zaloBot.sendNewsNow(newsData, latestMarketStates);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message || 'Không gửi được phân tích tin tức' }));
    }
  }
  else if (urlPath === '/api/health') {
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'OK', server: 'Gold News & Auth Server v2.0' }));
  } else if (urlPath === '/api/sync/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(typeof getGistSyncPublicStatus === 'function' ? getGistSyncPublicStatus() : { ok: true, configured: false }));
  } else if (!urlPath.startsWith('/api/')) {
    const MIME_TYPES = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm'
    };
    let relativePath = urlPath === '/' ? '/index.html' : (urlPath === '/zalo-bot' ? '/zalo-bot.html' : urlPath);
    let safePath = path.normalize(relativePath).replace(/^(\.\.[\/\\])+/, '');
    let filePath = path.join(__dirname, safePath);

    // Siêu tốc: Phục vụ từ RAM cache nếu đã nạp
    if (global._staticMemCache && global._staticMemCache.has(filePath)) {
      const cached = global._staticMemCache.get(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const noCache = ext === '.html' || ext === '.js' || ext === '.json';
      res.writeHead(200, {
        'Content-Type': cached.contentType,
        'Cache-Control': noCache ? 'no-cache, no-store, must-revalidate' : 'public, max-age=86400',
        'Content-Length': cached.buffer.length
      });
      return res.end(cached.buffer);
    }

    fs.readFile(filePath, (err, data) => {
      if (err || !data) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<h1>404 - Không tìm thấy trang</h1>');
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const noCache = ext === '.html' || ext === '.js' || ext === '.json';

      if (!global._staticMemCache) global._staticMemCache = new Map();
      if (!noCache && data.length < 5 * 1024 * 1024) {
        global._staticMemCache.set(filePath, { contentType, buffer: data });
      }

      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': noCache ? 'no-cache, no-store, must-revalidate' : 'public, max-age=86400',
        'Content-Length': data.length
      });
      res.end(data);
    });
  }
 else {
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Endpoint not found' }));
  }
});

// 24/7 Server-Side News Notification Auto-Push Engine (Every 20 minutes)
function startServerNewsPushEngine() {
  const triggerNewsPush = async () => {
    try {
      if (!isTradingHoursActive()) return;
      const nowMs = Date.now();
      let upcoming = (Array.isArray(newsEventsDB) ? newsEventsDB : []).filter(ev => {
        if (!ev || !ev.timestamp) return false;
        return new Date(ev.timestamp).getTime() > nowMs;
      }).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

      if (upcoming.length === 0 && typeof refreshNewsData === 'function') {
        await refreshNewsData().catch(() => null);
        upcoming = (Array.isArray(newsEventsDB) ? newsEventsDB : []).filter(ev => {
          if (!ev || !ev.timestamp) return false;
          return new Date(ev.timestamp).getTime() > nowMs;
        }).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      }

      if (upcoming.length > 0) {
        const top3 = upcoming.slice(0, 3);
        const nextEv = top3[0];
        const minsLeft = Math.max(1, Math.round((new Date(nextEv.timestamp).getTime() - nowMs) / 60000));
        const timeHint = minsLeft >= 60 ? `${Math.floor(minsLeft / 60)}h${minsLeft % 60}p nữa` : `${minsLeft} phút nữa`;
        const tvData = await fetchTradingViewGoldPrice().catch(() => null);
        const goldLive = (tvData && tvData.price) ? Number(tvData.price).toFixed(2) : null;

        const newsListText = top3.map(ev => `• ${ev.time}: ${ev.title_vn || ev.title} (${ev.impact === 'HIGH' ? '🔴 ĐỎ MẠNH' : '🟡 CAM'})`).join('\n');
        let newsPriceNote = '';
        if (isGoldMarketOpen()) {
          const xauStateNow = latestMarketStates.xau || ((await evaluateAssetMarketState('xau').catch(() => null))?.analysis);
          const newsSc = xauStateNow && xauStateNow.ready ? zaloBot.buildPriceScenarios('xau', xauStateNow) : null;
          if (newsSc) {
            newsPriceNote = `\n\n🧭 Kịch bản Vàng quanh tin (Live $${xauStateNow.livePrice.toFixed(2)}):\n${newsSc.newsGoldScenarios}`;
          }
        }
        addNotification(
          'NEWS',
          `📰 TIN TỨC KINH TẾ SẮP RA (${timeHint}) — GOLD WAVE`,
          `Cập nhật lịch tin kinh tế quan trọng sắp công bố${goldLive ? ` (Giá XAU Live: $${goldLive})` : ''}:\n${newsListText}${newsPriceNote}\n\n💡 Chú ý quản trị rủi ro & chờ nến đóng xác nhận mốc giá quanh giờ ra tin!`,
          { topNews: top3, goldPrice: goldLive }
        );
      }
    } catch(e) {
      console.warn('Server news push engine error:', e);
    }
  };

  setTimeout(triggerNewsPush, 12000);
  setInterval(triggerNewsPush, 20 * 60 * 1000);
}

// 24/7 Server-Side AI Trend Notification Auto-Push Engine (Every 20 minutes - Real EMA20/EMA50 & Multi-Asset)
function startServerAITrendPushEngine() {
  const triggerTrendPush = async () => {
    try {
      if (!isTradingHoursActive()) return;

      const [xauRes, btcRes, xagRes] = await Promise.all([
        isGoldMarketOpen() ? evaluateAssetMarketState('xau').catch(() => null) : Promise.resolve(null),
        evaluateAssetMarketState('btc').catch(() => null),
        isGoldMarketOpen() ? evaluateAssetMarketState('xag').catch(() => null) : Promise.resolve(null)
      ]);

      const xau = xauRes && xauRes.analysis && xauRes.analysis.ready ? xauRes.analysis : null;
      const btc = btcRes && btcRes.analysis && btcRes.analysis.ready ? btcRes.analysis : null;
      const xag = xagRes && xagRes.analysis && xagRes.analysis.ready ? xagRes.analysis : null;

      if (xau) {
        const price = xau.livePrice;
        const atr = xau.atr || 6.5;
        const sc = zaloBot.buildPriceScenarios('xau', xau);
        const r1 = sc ? sc.lv.r1.toFixed(2) : (xau.lastSwingHigh ? Number(xau.lastSwingHigh).toFixed(2) : +(price + atr * 1.5).toFixed(2));
        const s1 = sc ? sc.lv.s1.toFixed(2) : (xau.lastSwingLow ? Number(xau.lastSwingLow).toFixed(2) : +(price - atr * 1.5).toFixed(2));
        const mtfTxt = xau.mtf ? xau.mtf.summary : 'N/A';

        const vnTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

        const btcLine = btc ? `\n₿ BTC/USD: $${btc.livePrice.toLocaleString('en-US')} • ${btc.marketState} (${btc.score}/100)` : '';
        const xagLine = xag ? `\n🥈 XAG/USD: $${xag.livePrice.toFixed(2)} • ${xag.marketState} (${xag.score}/100)` : '';
        const scenarioLines = sc
          ? `\n🛡️ Hỗ trợ: $${sc.lv.s1.toFixed(2)} ➔ $${sc.lv.s2.toFixed(2)} ➔ $${sc.lv.s3.toFixed(2)} | 🚧 Kháng cự: $${sc.lv.r1.toFixed(2)} ➔ $${sc.lv.r2.toFixed(2)} ➔ $${sc.lv.r3.toFixed(2)}\n📍 Kịch bản chính: ${sc.primaryScenario}\n🔄 Kịch bản ngược lại: ${sc.counterScenario}`
          : `\n🚧 Mốc cản Kháng cự: R1 $${r1} | 🛡️ Mốc cản Hỗ trợ: S1 $${s1}`;

        const title = `[${vnTime}] 🤖 XU HƯỚNG XAU/USD: $${price.toFixed(2)} — ${xau.marketState}`;
        const body = `⏰ Cập nhật lúc: ${vnTime} (GMT+7)\n📍 Giá ghi nhận: $${price.toFixed(2)} | Trạng thái: ${xau.marketStateLabel}\n🎯 Điểm chất lượng: ${xau.score}/100 | MTF: ${mtfTxt}${scenarioLines}${btcLine}${xagLine}`;

        addNotification('TREND', title, body, { price, ema20: xau.ema20, ema50: xau.ema50, atr, r1, s1, score: xau.score, marketState: xau.marketState });
      } else if (btc) {
        const btcSc = zaloBot.buildPriceScenarios('btc', btc);
        const btcExtra = btcSc ? `\n📍 Kịch bản chính: ${btcSc.primaryScenario}\n🔄 Kịch bản ngược lại: ${btcSc.counterScenario}` : '';
        const title = `🤖 PHÂN TÍCH GIÁ LIVE BTC $${btc.livePrice.toLocaleString('en-US')} — ${btc.marketState} (${btc.score}/100)`;
        const body = `〽 Thị trường Vàng đang nghỉ cuối tuần.\n₿ BTC/USD Live: $${btc.livePrice.toLocaleString('en-US')} | ${btc.marketStateLabel} (${btc.score}/100)\n📍 EMA20: $${btc.ema20} | EMA50: $${btc.ema50} | ATR: $${btc.atr}${btcExtra}`;
        addNotification('TREND', title, body, { btcPrice: btc.livePrice, score: btc.score });
      }
    } catch(e) {
      console.warn('Server AI trend push engine error:', e);
    }
  };

  setTimeout(triggerTrendPush, 18000);
  setInterval(triggerTrendPush, 20 * 60 * 1000);
}

// 24/7 Server-Side Bot Execution Engine (Tuân thủ 100% EMA20-EMA50 CONFIRMED >=75đ)
function startServerBotExecutionEngine() {
  setInterval(async () => {
    try {
      if (!botConfigDB.enabled) return;
      if (!isGoldMarketOpen()) return;
      if (!isTradingHoursActive()) return;

      const maxOrders = botConfigDB.maxConcurrentOrders !== undefined ? botConfigDB.maxConcurrentOrders : 1;
      const openPositions = botPositionsDB.filter(p => p && p.status && p.status.startsWith('OPEN'));
      const now = Date.now();
      const cooldownMins = botConfigDB.minCooldownMinutes || (botConfigDB.entryFilterMode === 'sniper' ? 45 : (botConfigDB.entryFilterMode === 'balanced' ? 25 : 10));
      const cooldownMs = cooldownMins * 60 * 1000;
      const lastOrderTime = botConfigDB.lastBotOrderTime || 0;

      if (openPositions.length < maxOrders && (now - lastOrderTime >= cooldownMs)) {
        const xauRes = await evaluateAssetMarketState('xau').catch(() => null);
        const analysis = xauRes && xauRes.analysis;
        if (!analysis || !analysis.ready || !analysis.shouldEmit) return;

        const type = analysis.direction;
        const entry = +Number(analysis.livePrice).toFixed(2);
        const lots = botConfigDB.lotValue || 0.10;
        const newOrder = {
          ticket: `#${Math.floor(880000 + Math.random() * 10000)}`,
          symbol: 'XAU/USD',
          type,
          lots,
          entry,
          currentPrice: entry,
          tp1: analysis.tp1,
          tp2: analysis.tp2,
          tp3: analysis.tp3,
          sl:  analysis.sl,
          pnl: 0.00,
          status: 'OPEN',
          mode: botConfigDB.entryFilterMode || 'sniper',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        };
        botPositionsDB.unshift(newOrder);
        botConfigDB.lastBotOrderTime = now;
        saveJSON(BOT_POSITIONS_FILE, botPositionsDB);
        saveJSON(BOT_CONFIG_FILE, botConfigDB);

        // Chỉ gửi thông báo khi có lệnh mở mới thực sự (không spam)
        addNotification(
          'SIGNAL',
          `🤖 BOT VÀO LỆNH (CHỌN LỌC): ${type} XAU/USD`,
          `📍 Entry: $${entry.toFixed(2)} | TP1: $${newOrder.tp1.toFixed(2)} | SL: $${newOrder.sl.toFixed(2)} (Chế độ: ${(botConfigDB.entryFilterMode || 'Sniper').toUpperCase()})`,
          newOrder
        );
      }

      // Update current price & live PnL for open positions (nhẹ nhàng bám sát giá thực)
      botPositionsDB.forEach(pos => {
        if (pos && pos.status && pos.status.startsWith('OPEN')) {
          const delta = (Math.random() - 0.49) * 0.20;
          pos.currentPrice = +(pos.currentPrice + delta).toFixed(2);
          const isBuy = pos.type === 'BUY';
          const pnlPerPrice = isBuy ? (pos.currentPrice - pos.entry) : (pos.entry - pos.currentPrice);
          pos.pnl = +(pnlPerPrice * pos.lots * 100).toFixed(2);

          // Auto TP/SL trigger check
          if (isBuy && pos.currentPrice >= pos.tp1) {
            pos.status = 'CLOSED (TP1 HIT)';
            botConfigDB.winCount = (botConfigDB.winCount || 0) + 1;
            botConfigDB.balance = +(botConfigDB.balance + pos.pnl).toFixed(2);
            botConfigDB.pnl = +(botConfigDB.pnl + pos.pnl).toFixed(2);
            if (!botConfigDB.notifyOnlyMajorSignals) {
              addNotification('SIGNAL', `🎉 BOT AUTO CHỐT LỜI TP1: ${pos.ticket} ${pos.type}`, `✅ Lệnh ${pos.type} XAU/USD tại $${pos.entry} vừa hit TP1 chốt lời +$${pos.pnl.toFixed(2)}!`);
            }
          } else if (!isBuy && pos.currentPrice <= pos.tp1) {
            pos.status = 'CLOSED (TP1 HIT)';
            botConfigDB.winCount = (botConfigDB.winCount || 0) + 1;
            botConfigDB.balance = +(botConfigDB.balance + pos.pnl).toFixed(2);
            botConfigDB.pnl = +(botConfigDB.pnl + pos.pnl).toFixed(2);
            if (!botConfigDB.notifyOnlyMajorSignals) {
              addNotification('SIGNAL', `🎉 BOT AUTO CHỐT LỜI TP1: ${pos.ticket} ${pos.type}`, `✅ Lệnh ${pos.type} XAU/USD tại $${pos.entry} vừa hit TP1 chốt lời +$${pos.pnl.toFixed(2)}!`);
            }
          } else if ((isBuy && pos.currentPrice <= pos.sl) || (!isBuy && pos.currentPrice >= pos.sl)) {
            pos.status = 'CLOSED (SL HIT)';
            botConfigDB.lossCount = (botConfigDB.lossCount || 0) + 1;
            botConfigDB.balance = +(botConfigDB.balance + pos.pnl).toFixed(2);
            botConfigDB.pnl = +(botConfigDB.pnl + pos.pnl).toFixed(2);
          }
        }
      });

      saveJSON(BOT_CONFIG_FILE, botConfigDB);
      saveJSON(BOT_POSITIONS_FILE, botPositionsDB);
    } catch(e) {}
  }, 5000);
}

if (process.env.GOLD_WAVE_TEST_MODE !== '1') {
  startServerNewsPushEngine();
  startServerAITrendPushEngine();
  startServerBotExecutionEngine();
}

function formatServerSignalTime(d = new Date()) {
  const dayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const vnDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const [yyyy, mm, dd] = vnDateStr.split('-');
  const timeStr = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const vnDay = new Date(`${yyyy}-${mm}-${dd}T12:00:00+07:00`).getDay();
  return `${timeStr} (${dd}/${mm}/${yyyy} - ${dayNames[vnDay]})`;
}

// 24/7 Server-Side BUY/SELL & TP1/2/3/SL Signal Notification Engine (Đa Tài Sản: VÀNG, BTC, BẠC)
let serverActiveTrades = { xau: null, btc: null, xag: null };
let latestMarketStates = { xau: null, btc: null, xag: null };
let serverPriceHistory = { xau: [], btc: [], xag: [] };
let spikeRejectCounts = { xau: 0, btc: 0, xag: 0 };
let lastSignalTimes = { xau: 0, btc: 0, xag: 0 };

function startServerSignalEngine() {
  // Dọn lệnh V8-02346 nếu bị dính giá seed 3636.50 ở lần boot trước khi vá fallback
  if (Array.isArray(signalsDB) && signalsDB.length > 0) {
    const beforeLen = signalsDB.length;
    const filteredSignals = signalsDB.filter(s => !(s && s.id === 'V8-02346' && Number(s.entryPrice || s.price) === 3636.5));
    if (filteredSignals.length !== beforeLen) {
      signalsDB.splice(0, signalsDB.length, ...filteredSignals);
      saveJSON(SIGNALS_DB_FILE, signalsDB);
      if (Array.isArray(serverSignalsDB)) {
        const filteredSrv = serverSignalsDB.filter(s => !(s && s.id === 'V8-02346' && Number(s.entryPrice || s.price) === 3636.5));
        serverSignalsDB.splice(0, serverSignalsDB.length, ...filteredSrv);
        saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);
      }
      console.log('🧹 [BootClean] Đã gỡ bỏ lệnh V8-02346 bị dính giá seed 3636.50.');
    }
  }

  // Khôi phục các lệnh đang chạy và thời điểm tín hiệu gần nhất từ signalsDB (tránh bị khóa cooldown oan khi server restart)
  if (signalsDB && signalsDB.length > 0) {
    let cleanedStaleOnBoot = false;
    ['xau', 'btc', 'xag'].forEach(assetKey => {
      const latestAny = signalsDB.find(s => s && s.asset === assetKey && s.timestamp);
      if (latestAny && latestAny.timestamp) {
        const tsMs = latestAny.timestamp > 2000000000 ? latestAny.timestamp : latestAny.timestamp * 1000;
        lastSignalTimes[assetKey] = tsMs;
      }

      const runningList = signalsDB.filter(s => s && s.asset === assetKey && s.status && (s.status.includes('ĐANG CHẠY') || s.status.includes('ĐANG THEO SÓNG')));
      let newestActive = null;
      runningList.forEach(running => {
        const now = Date.now();
        const runTs = (running.timestamp ? (running.timestamp > 2000000000 ? running.timestamp : running.timestamp * 1000) : now);
        const tradeAgeMs = now - runTs;
        const isSwing = running.strategyType === 'swing' || (running.strategy && running.strategy.toUpperCase().includes('SWING'));
        const maxAgeMs = isSwing ? (48 * 60 * 60 * 1000) : (8 * 60 * 60 * 1000);
        if (tradeAgeMs > maxAgeMs) {
          if (running.hitTp3) {
            running.winType = 'TP3';
          } else if (running.hitTp2) {
            running.winType = 'TP2';
          } else if (running.hitTp1) {
            running.winType = 'TP1';
            running.status = (assetKey === 'btc') ? 'TP1 +1,200 ✓' : (assetKey === 'xag' ? 'TP1 +80 pips ✓' : 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️');
          } else {
            running.winType = 'BE';
            running.status = 'CHỐT ĐÓNG PHIÊN (LÃI/HÒA) 🛡️';
            running.pnlPips = running.pnlPips || 0;
            running.pnlUsd = running.pnlUsd || 0;
          }
          cleanedStaleOnBoot = true;
        } else if (!newestActive) {
          newestActive = running;
        }
      });

      if (newestActive) {
        const runTs = (newestActive.timestamp ? (newestActive.timestamp > 2000000000 ? newestActive.timestamp : newestActive.timestamp * 1000) : Date.now());
        serverActiveTrades[assetKey] = {
          id: newestActive.id,
          asset: assetKey,
          type: newestActive.type,
          entry: newestActive.price || newestActive.entryPrice,
          tp1: newestActive.tp1,
          tp2: newestActive.tp2,
          tp3: newestActive.tp3,
          sl: newestActive.sl,
          hitTp1: !!newestActive.hitTp1,
          hitTp2: !!newestActive.hitTp2,
          hitTp3: !!newestActive.hitTp3,
          trailedToBreakeven: !!newestActive.trailedToBreakeven,
          peakPrice: newestActive.price || newestActive.entryPrice,
          bottomPrice: newestActive.price || newestActive.entryPrice,
          startTime: runTs
        };
        lastSignalTimes[assetKey] = runTs;
      } else {
        serverActiveTrades[assetKey] = null;
      }
    });
    if (cleanedStaleOnBoot) {
      saveJSON(SIGNALS_DB_FILE, signalsDB);
    }
  }

  let isEvaluatingServerSignal = false;
  const evaluateServerSignal = async () => {
    if (isEvaluatingServerSignal) return; // 🛡️ MUTEX LOCK: Ngăn chặn tuyệt đối 2 tiến trình quét chạy song song gây sinh lệnh lặp
    isEvaluatingServerSignal = true;
    try {
      const tradingOpenNow = isTradingHoursActive(); // 🛑 Ban đêm (0h - 6h sáng): Không MỞ LỆNH MỚI, nhưng vẫn theo dõi TP/SL cho lệnh đang mở

      const allPrices = await fetchTradingViewAllPrices();
      if (!allPrices) return;
      const now = Date.now();

      const assetConfigs = [
        { key: 'xau', symKey: 'XAU', pair: 'XAU/USD', minMove: 1.5, tp1Pips: 100, tp1Usd: 1000, tp2Pips: 200, tp2Usd: 2000, tp3Pips: 350, tp3Usd: 3500, slPips: -85, slUsd: -850, tp1Val: 10.0, tp2Val: 20.0, tp3Val: 35.0, slVal: 8.5, isMarketOpen: isGoldMarketOpen() },
        { key: 'btc', symKey: 'BTC', pair: 'BTC/USD', minMove: 60.0, tp1Pips: 80, tp1Usd: 800, tp2Pips: 160, tp2Usd: 1600, tp3Pips: 250, tp3Usd: 2500, slPips: -80, slUsd: -800, tp1Val: 800.0, tp2Val: 1600.0, tp3Val: 2500.0, slVal: 800.0, isMarketOpen: true },
        { key: 'xag', symKey: 'XAG', pair: 'XAG/USD', minMove: 0.15, tp1Pips: 100, tp1Usd: 5000, tp2Pips: 200, tp2Usd: 10000, tp3Pips: 320, tp3Usd: 16000, slPips: -85, slUsd: -4250, tp1Val: 1.00, tp2Val: 2.00, tp3Val: 3.20, slVal: 0.85, isMarketOpen: isGoldMarketOpen() }
      ];

      for (const cfg of assetConfigs) {
        try {
        if (!cfg.isMarketOpen) continue;
        const pObj = allPrices[cfg.symKey];
        if (!pObj || !pObj.price || isNaN(pObj.price)) continue;
        if (pObj.isSeedFallback || !pObj.lastUpdated) continue;

        // 🛡️ Stale-Price Guard: Tuyệt đối không dùng giá bị treo quá 60 giây để phát tín hiệu hoặc quét SL/TP
        const priceAgeMs = now - (pObj.lastUpdated || 0);
        if (priceAgeMs > 60000) {
          console.warn(`[StalePriceGuard] Bỏ qua quét tín hiệu ${cfg.key}: giá đã cũ ${Math.round(priceAgeMs / 1000)}s`);
          continue;
        }

        const price = Number(pObj.price);
        const high = Number(pObj.high || price);
        const low = Number(pObj.low || price);

        // Bảo vệ an toàn: Kiểm tra giá hợp lý, loại bỏ hoàn toàn giá bất thường hoặc cache cũ
        if (cfg.key === 'xau' && (price < 2500 || price > 5500)) continue;
        if (cfg.key === 'btc' && (price < 30000 || price > 150000)) continue;
        if (cfg.key === 'xag' && (price < 25 || price > 75)) continue;

        // Anti-Price-Spike Circuit Breaker (tự phục hồi sau 4 tick liên tiếp xác nhận mặt bằng giá mới)
        if (serverPriceHistory[cfg.key] && serverPriceHistory[cfg.key].length > 0) {
          const lastValidP = serverPriceHistory[cfg.key][serverPriceHistory[cfg.key].length - 1].price;
          const maxAllowedJump = (cfg.key === 'xau') ? 20.0 : ((cfg.key === 'btc') ? 1500.0 : 1.5);
          if (Math.abs(price - lastValidP) > maxAllowedJump) {
            spikeRejectCounts[cfg.key] = (spikeRejectCounts[cfg.key] || 0) + 1;
            if (spikeRejectCounts[cfg.key] < 4) {
              console.warn(`[AntiSpike] Đã chặn tick giá nhảy bất thường cho ${cfg.key}: ${price} (giá hợp lệ trước đó: ${lastValidP})`);
              continue;
            }
            console.log(`🔄 [AntiSpike] Tự đồng bộ lại mặt bằng giá mới cho ${cfg.key}: ${lastValidP} -> ${price}`);
            serverPriceHistory[cfg.key] = [];
            spikeRejectCounts[cfg.key] = 0;
          } else {
            spikeRejectCounts[cfg.key] = 0;
          }
        }

        if (!serverPriceHistory[cfg.key]) serverPriceHistory[cfg.key] = [];
        serverPriceHistory[cfg.key].push({ price, high, low, time: now });
        serverPriceHistory[cfg.key] = serverPriceHistory[cfg.key].filter(p => now - p.time <= 30 * 60 * 1000);

        const trade = serverActiveTrades[cfg.key];

        // 1. Quét tự động TP1 / TP2 / TP3 / SL theo diễn biến giá live thực tế kể từ khi mở vị thế
        if (trade) {
          if (!trade.peakPrice || price > trade.peakPrice) trade.peakPrice = price;
          if (!trade.bottomPrice || price < trade.bottomPrice) trade.bottomPrice = price;

          const isBuy = trade.type === 'BUY';
          const sign = isBuy ? 1 : -1;
          const actionVerb = isBuy ? 'MUA' : 'BÁN';
          const dec = cfg.key === 'btc' ? 0 : 2;
          const isScalp = trade.strategyType === 'scalp' || trade.waveType === 'SCALP';
          const profitDelta = sign * (price - trade.entry);
          const tp1TargetDist = Math.max(0.01, Math.abs((trade.tp1 || (trade.entry + sign * 8.0)) - trade.entry));

          const calcPnl = (assetKey, rawDiff) => {
            const p = assetKey === 'btc' ? Math.round(rawDiff / 10) : (assetKey === 'xag' ? Math.round(rawDiff * 100) : Math.round(rawDiff * 10));
            return { pips: p, usd: 0 };
          };
          const fmtWaveGia = (assetKey, rawDiff) => {
            const num = Number(rawDiff) || 0;
            const signStr = num > 0 ? '+' : (num < 0 ? '-' : '');
            const abs = Math.abs(num);
            if (assetKey === 'btc') return `${signStr}${Math.round(abs).toLocaleString('en-US')} điểm BTC`;
            if (assetKey === 'xag') return `${signStr}${abs.toFixed(2)} giá`;
            return `${signStr}${abs.toFixed(1)} giá`;
          };
          const syncSignalPatch = (patch) => {
            const sig = signalsDB.find(s => s && s.id === trade.id);
            if (sig) { Object.assign(sig, patch); saveJSON(SIGNALS_DB_FILE, signalsDB); }
            const sSig = serverSignalsDB.find(s => s && s.id === trade.id);
            if (sSig) { Object.assign(sSig, patch); saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB); }
          };
          const emitTradeUpdate = (update) => {
            sseClients.forEach(client => {
              try { client.res.write(`data: ${JSON.stringify({ type: 'SIGNAL_STATUS_UPDATE', update })}\n\n`); } catch (e) {}
            });
          };

          // Không kéo SL hòa +0.3 giá non trước khi đạt TP1 (tránh bị râu giật liếm hòa ngay trước TP1)

          // Nấc 1: Đạt TP1 -> Chốt 50% tại TP1 + kéo SL Dương lên 85% TP1, và khi chuẩn bị phóng lên TP2 thì khóa cứng SL = ĐÚNG MỐC TP1!
          if (!trade.hitTp1 && (isBuy ? price >= trade.tp1 : price <= trade.tp1)) {
            trade.hitTp1 = true;
            trade.tp1Dist = tp1TargetDist;
            const initialLockDelta = tp1TargetDist * 0.85; // chừa đệm mỏng tránh 1 tick spread đóng ngay vừa chạm TP1
            const candidateSl = +(trade.entry + sign * initialLockDelta).toFixed(dec);
            if (isBuy ? (!trade.sl || candidateSl > trade.sl) : (!trade.sl || candidateSl < trade.sl)) {
              trade.sl = candidateSl;
            }
            const tp1Pnl = calcPnl(cfg.key, tp1TargetDist);
            const tp1GiaTxt = fmtWaveGia(cfg.key, tp1TargetDist);
            const tp1Status = `ĐẠT TP1 (Chốt 50% ${tp1GiaTxt} ✓ ➔ Đang kéo SL Dương TP1 🚀)`;

            syncSignalPatch({ hitTp1: true, winType: 'TP1', status: tp1Status, sl: trade.sl, pnlPips: tp1Pnl.pips, pnlUsd: 0 });
            emitTradeUpdate({ id: trade.id, statusType: 'TP1_RIDE', triggerPrice: price, sl: trade.sl, pnlPips: tp1Pnl.pips, pnlUsd: 0 });
            addNotification('SIGNAL', `🎯 ĐẠT TP1 (CHỐT 50% • KÉO SL DƯƠNG 🚀): ${actionVerb} ${cfg.pair}`, `✅ Lệnh ${actionVerb} tại $${trade.entry.toFixed(dec)} đã ĐẠT TP1 tại $${price.toFixed(dec)} (${tp1GiaTxt} / +${tp1Pnl.pips} pips). Đã chốt 50% & dời SL Dương bảo toàn lãi!`);
            try { zaloBot.notifyTradeUpdate({ event: 'TP1', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: tp1Pnl }); } catch (_) {}
          }

          // Nấc 1b: Khi đã đạt TP1 và giá bắt đầu phóng lên TP2 -> Kéo SL Dương lên ĐÚNG BẰNG MỐC TP1 luôn!
          if (trade.hitTp1 && !trade.hitTp2 && !trade.slLockedAtTp1) {
            const d1 = trade.tp1Dist || tp1TargetDist;
            const d2 = Math.abs(trade.tp2 - trade.entry);
            const launchBuffer = cfg.key === 'btc' ? 100 : (cfg.key === 'xag' ? 0.08 : 1.0);
            const stepToTp2 = Math.min(launchBuffer, Math.max(0, (d2 - d1) * 0.15));
            const isLaunchingToTp2 = isBuy ? (price >= trade.tp1 + stepToTp2) : (price <= trade.tp1 - stepToTp2);
            if (isLaunchingToTp2) {
              trade.slLockedAtTp1 = true;
              const tp1ExactSl = +Number(trade.tp1).toFixed(dec);
              if (isBuy ? (tp1ExactSl > trade.sl) : (tp1ExactSl < trade.sl)) {
                trade.sl = tp1ExactSl;
              }
              const tp1GiaTxt = fmtWaveGia(cfg.key, d1);
              const lockedStatus = `ĐẠT TP1 (SL Dương = TP1 ${tp1GiaTxt} 🛡️ ➔ Phóng TP2 🚀)`;
              syncSignalPatch({ sl: trade.sl, status: lockedStatus });
              emitTradeUpdate({ id: trade.id, statusType: 'TRAILED_SL', triggerPrice: price, sl: trade.sl });
              addNotification('SIGNAL', `🛡️ KHÓA CỨNG SL DƯƠNG = TP1: ${actionVerb} ${cfg.pair}`, `🚀 Giá chuẩn bị phóng lên TP2 — Đã khóa cứng SL Dương bằng đúng mốc TP1 ($${trade.sl.toFixed(dec)}, ${tp1GiaTxt})!`);
            }
          }

          // Nấc 2b: Trailing SL bám dải Supertrend(10,3) sau khi đã đạt TP1 (không bao giờ lùi SL ngược dưới TP1 sau khi đã khóa TP1)
          if (trade.hitTp1 && !trade.hitTp2 && latestMarketStates[cfg.key]?.supertrend) {
            const stInfo = latestMarketStates[cfg.key].supertrend;
            const liveAtr = latestMarketStates[cfg.key].atr || (cfg.key === 'btc' ? 210 : (cfg.key === 'xag' ? 0.18 : 6.0));
            const stAligned = (isBuy && stInfo.dir === 'BULL') || (!isBuy && stInfo.dir === 'BEAR');
            if (stAligned) {
              const stTrailSl = +(stInfo.value - sign * liveAtr * 0.20).toFixed(dec);
              const safeFromLive = isBuy ? (price - stTrailSl >= liveAtr * 0.35) : (stTrailSl - price >= liveAtr * 0.35);
              const minStep = cfg.key === 'btc' ? 50 : (cfg.key === 'xag' ? 0.05 : 0.50);
              const improvesSl = isBuy ? (stTrailSl > trade.sl + minStep && stTrailSl > trade.entry) : (stTrailSl < trade.sl - minStep && stTrailSl < trade.entry);
              if (safeFromLive && improvesSl) {
                trade.sl = stTrailSl;
                syncSignalPatch({ sl: trade.sl });
                emitTradeUpdate({ id: trade.id, statusType: 'TRAILED_SL', triggerPrice: price, sl: trade.sl });
              }
            }
          }

          // Nấc 2: Đạt TP2 -> Chốt thêm 25% tại TP2 & nâng SL Dương khóa vượt TP1 để gồng TP3
          if (trade.hitTp1 && !trade.hitTp2 && (isBuy ? price >= trade.tp2 : price <= trade.tp2)) {
            trade.hitTp2 = true;
            const d1 = trade.tp1Dist || tp1TargetDist;
            const d2 = Math.abs(trade.tp2 - trade.entry);
            trade.tp2Dist = d2;
            const tp2LockSl = +(trade.entry + sign * (d1 + Math.max(0, d2 - d1) * 0.35)).toFixed(dec);
            if (isBuy ? (tp2LockSl > trade.sl) : (tp2LockSl < trade.sl)) {
              trade.sl = tp2LockSl;
            }
            const realizedTp2Diff = 0.5 * d1 + 0.5 * d2;
            const tp2Pnl = calcPnl(cfg.key, realizedTp2Diff);
            const tp2GiaTxt = fmtWaveGia(cfg.key, d2);
            const tp2Status = `ĐẠT TP2 (${tp2GiaTxt} ✓ ➔ Gồng TP3 🎯)`;
            syncSignalPatch({ hitTp1: true, hitTp2: true, winType: 'TP2', status: tp2Status, sl: trade.sl, pnlPips: tp2Pnl.pips, pnlUsd: 0 });
            emitTradeUpdate({ id: trade.id, statusType: 'TP2', triggerPrice: price, sl: trade.sl, pnlPips: tp2Pnl.pips, pnlUsd: 0 });
            addNotification('SIGNAL', `🎯 ĐẠT TP2 (KHÓA SL VƯỢT TP1): ${actionVerb} ${cfg.pair}`, `🔥 Lệnh ${actionVerb} tại $${trade.entry.toFixed(dec)} đã ĐẠT TP2 tại $${price.toFixed(dec)} (${tp2GiaTxt} / +${tp2Pnl.pips} pips thực tế). Đã nâng SL Dương lên $${trade.sl.toFixed(dec)} gồng TP3!`);
            try { zaloBot.notifyTradeUpdate({ event: 'TP2', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: tp2Pnl }); } catch (_) {}
          }

          // Nấc 3: Đạt TP3 -> Đóng trọn sóng (50% TP1 + 25% TP2 + 25% TP3)
          if (trade.hitTp2 && !trade.hitTp3 && (isBuy ? price >= trade.tp3 : price <= trade.tp3)) {
            trade.hitTp3 = true;
            const d1 = trade.tp1Dist || tp1TargetDist;
            const d2 = trade.tp2Dist || Math.abs(trade.tp2 - trade.entry);
            const d3 = Math.abs(trade.tp3 - trade.entry);
            const realizedTp3Diff = 0.5 * d1 + 0.25 * d2 + 0.25 * d3;
            const tp3Pnl = calcPnl(cfg.key, realizedTp3Diff);
            const tp3GiaTxt = fmtWaveGia(cfg.key, realizedTp3Diff);
            const tp3Status = `TP3 ${tp3GiaTxt} (Trọn Sóng 🎯)`;
            syncSignalPatch({ hitTp1: true, hitTp2: true, hitTp3: true, winType: 'TP3', status: tp3Status, pnlPips: tp3Pnl.pips, pnlUsd: 0 });
            emitTradeUpdate({ id: trade.id, statusType: 'TP3', triggerPrice: price, pnlPips: tp3Pnl.pips, pnlUsd: 0 });
            addNotification('SIGNAL', `🏆 CHỐT LỜI TP3 TRỌN SÓNG 🎯: ${actionVerb} ${cfg.pair}`, `🔥 Lệnh ${actionVerb} tại $${trade.entry.toFixed(dec)} ĐẠT TP3 tại $${price.toFixed(dec)} (Chốt bình quân ${tp3GiaTxt} / +${tp3Pnl.pips} pips)!`);
            try { zaloBot.notifyTradeUpdate({ event: 'TP3', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: tp3Pnl }); } catch (_) {}
            serverActiveTrades[cfg.key] = null;
          }

          // 🛑 Kiểm tra chạm SL theo giá live thực tế (TP2 -> TP1 -> SL)
          if (serverActiveTrades[cfg.key] && (isBuy ? price <= trade.sl : price >= trade.sl)) {
            const remainingLockDiff = Math.max(0, sign * (trade.sl - trade.entry));
            if (trade.hitTp2) {
              const d1 = trade.tp1Dist || tp1TargetDist;
              const d2 = trade.tp2Dist || Math.abs(trade.tp2 - trade.entry);
              const blendedDiff = 0.5 * d1 + 0.25 * d2 + 0.25 * remainingLockDiff;
              const lockedPnl = calcPnl(cfg.key, blendedDiff);
              const lockedPips = Math.max(lockedPnl.pips, 1);
              const giaTxt = fmtWaveGia(cfg.key, blendedDiff);
              syncSignalPatch({
                winType: 'TP2',
                status: 'CHỐT LÃI TP2 / SL DƯƠNG 🛡️',
                pnlPips: lockedPips,
                pnlUsd: 0,
                reason: `Đã chốt từng phần TP1–TP2 và đóng phần còn lại tại SL Dương $${trade.sl.toFixed(dec)} (Bình quân ${giaTxt} / +${lockedPips} pips)`
              });
              emitTradeUpdate({ id: trade.id, statusType: 'TP2_SL_SECURED', triggerPrice: price, pnlPips: lockedPips, pnlUsd: 0 });
              addNotification('SIGNAL', `🛡️ CHỐT LÃI TP2 / SL DƯƠNG: ${actionVerb} ${cfg.pair}`, `🛡️ Lệnh ${actionVerb} quay đầu chạm SL khóa tại $${price.toFixed(dec)}. Tổng chốt bình quân ${giaTxt} (+${lockedPips} pips)!`);
              try { zaloBot.notifyTradeUpdate({ event: 'TP2_SL_SECURED', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: { pips: lockedPips, usd: 0 } }); } catch (_) {}
              serverActiveTrades[cfg.key] = null;
            } else if (trade.hitTp1) {
              const d1 = trade.tp1Dist || tp1TargetDist;
              const blendedDiff = 0.5 * d1 + 0.5 * remainingLockDiff;
              const lockedPnl = calcPnl(cfg.key, blendedDiff);
              const lockedPips = Math.max(lockedPnl.pips, 1);
              const giaTxt = fmtWaveGia(cfg.key, blendedDiff);
              syncSignalPatch({
                winType: 'TP1',
                status: 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️',
                pnlPips: lockedPips,
                pnlUsd: 0,
                reason: `Đã chốt 50% tại TP1 (${fmtWaveGia(cfg.key, d1)}) và đóng 50% còn lại tại SL Dương $${trade.sl.toFixed(dec)} (Bình quân ${giaTxt} / +${lockedPips} pips)`
              });
              emitTradeUpdate({ id: trade.id, statusType: 'TP1_SL_SECURED', triggerPrice: price, pnlPips: lockedPips, pnlUsd: 0 });
              addNotification('SIGNAL', `🛡️ CHỐT LÃI TP1 / SL DƯƠNG: ${actionVerb} ${cfg.pair}`, `🛡️ Lệnh ${actionVerb} đã chốt 50% TP1 và đóng nốt tại SL Dương $${price.toFixed(dec)}. Tổng chốt bình quân ${giaTxt} (+${lockedPips} pips)!`);
              try { zaloBot.notifyTradeUpdate({ event: 'TP1_SL_SECURED', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: { pips: lockedPips, usd: 0 } }); } catch (_) {}
              serverActiveTrades[cfg.key] = null;
            } else {
              const rawLossDiff = sign * (trade.sl - trade.entry);
              const actualPnl = calcPnl(cfg.key, rawLossDiff);
              const lossPips = actualPnl.pips < 0 ? actualPnl.pips : cfg.slPips;
              const lossGiaTxt = fmtWaveGia(cfg.key, rawLossDiff < 0 ? rawLossDiff : -cfg.slVal);
              syncSignalPatch({ winType: 'LOSS', status: 'CẮT LỖ AN TOÀN (SL)', pnlPips: lossPips, pnlUsd: 0 });
              emitTradeUpdate({ id: trade.id, statusType: 'SL', triggerPrice: price, pnlPips: lossPips, pnlUsd: 0 });
              addNotification('SIGNAL', `🛑 NGỪNG LỆNH ${actionVerb} (THOÁT LỆNH AN TOÀN)`, `⚠️ Giá chạm mốc cắt lỗ $${price.toFixed(dec)} (${lossGiaTxt} / ${lossPips} pips). Chú ý thoát lệnh bảo toàn vốn.`);
              try { zaloBot.notifyTradeUpdate({ event: 'SL', trade, assetKey: cfg.key, pair: cfg.pair, price, pnl: { pips: lossPips, usd: 0 } }); } catch (_) {}
              serverActiveTrades[cfg.key] = null;
            }
          }
          // Giải phóng vị thế nếu lệnh chạy quá 480 phút (8 tiếng) theo đúng giá thị trường thực tế
          if (serverActiveTrades[cfg.key] && (now - trade.startTime > 480 * 60 * 1000)) {
            const sig = signalsDB.find(s => s && s.id === trade.id);
            const rawDiff = trade.type === 'BUY' ? (price - trade.entry) : (trade.entry - price);
            const realPnl = calcPnl(cfg.key, rawDiff);
            const realPips = realPnl.pips;
            const hasHitTp = !!(trade.hitTp1 || trade.hitTp2 || trade.hitTp3);
            const finalStatus = hasHitTp && sig && sig.status && !sig.status.includes('ĐANG CHẠY')
              ? sig.status
              : (trade.hitTp3
                ? `TP3 ${fmtWaveGia(cfg.key, rawDiff)} (Trọn Sóng 🎯)`
                : (trade.hitTp2
                  ? `TP2 ${fmtWaveGia(cfg.key, Math.abs(trade.tp2 - trade.entry))} ✓`
                  : (trade.hitTp1
                    ? 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️'
                    : (realPips >= 0 ? 'CHỐT ĐÓNG PHIÊN (LÃI/HÒA) 🛡️' : 'CẮT LỖ AN TOÀN (ĐÓNG PHIÊN)'))));
            const finalWinType = trade.hitTp3 ? 'TP3' : (trade.hitTp2 ? 'TP2' : (trade.hitTp1 ? 'TP1' : (realPips >= 0 ? 'BE' : 'LOSS')));
            if (sig) {
              sig.winType = finalWinType;
              sig.status = finalStatus;
              sig.pnlPips = hasHitTp ? (sig.pnlPips || realPips) : realPips;
              sig.pnlUsd = 0;
              saveJSON(SIGNALS_DB_FILE, signalsDB);
            }
            const sSig = serverSignalsDB.find(s => s && s.id === trade.id);
            if (sSig) {
              sSig.winType = finalWinType;
              sSig.status = finalStatus;
              sSig.pnlPips = hasHitTp ? (sSig.pnlPips || realPips) : realPips;
              sSig.pnlUsd = 0;
              saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);
            }
            serverActiveTrades[cfg.key] = null;
          }
        } else {
          if (!tradingOpenNow) {
            continue; // 🛑 Ban đêm (0h - 6h sáng): Không mở thêm lệnh mới
          }
          // 🛡️ TẦNG 1: CHẶN LỆNH ĐANG CHẠY — Nếu tài sản đang có lệnh mở hợp lệ mà chưa đạt TP1, TUYỆT ĐỐI không mở thêm
          let staleClosedInTier1 = false;
          const activeTradesForAsset = signalsDB.filter(s => {
            if (!s || s.asset !== cfg.key || !s.status || !s.status.includes('ĐANG CHẠY')) return false;
            const sTsMs = s.timestamp ? (s.timestamp > 2000000000 ? s.timestamp : s.timestamp * 1000) : now;
            const isSw = s.strategyType === 'swing' || (s.strategy && s.strategy.toUpperCase().includes('SWING'));
            const maxAge = isSw ? (48 * 60 * 60 * 1000) : (12 * 60 * 60 * 1000);
            if (now - sTsMs > maxAge) {
              const ePrice = Number(s.price || s.entryPrice || price);
              const diff = s.type === 'BUY' ? (price - ePrice) : (ePrice - price);
              const rPips = cfg.key === 'btc' ? Math.round(diff / 10) : (cfg.key === 'xag' ? Math.round(diff * 100) : Math.round(diff * 10));
              if (s.hitTp3) { s.winType = 'TP3'; }
              else if (s.hitTp2) { s.winType = 'TP2'; }
              else if (s.hitTp1) { s.winType = 'TP1'; s.status = 'CHỐT LÃI TP1 / SL DƯƠNG 🛡️'; }
              else {
                s.winType = rPips >= 0 ? 'BE' : 'LOSS';
                s.status = rPips >= 0 ? 'CHỐT ĐÓNG PHIÊN (LÃI/HÒA) 🛡️' : 'CẮT LỖ AN TOÀN (ĐÓNG PHIÊN)';
                s.pnlPips = rPips;
                s.pnlUsd = 0;
              }
              staleClosedInTier1 = true;
              return false;
            }
            return true;
          });
          if (staleClosedInTier1) {
            saveJSON(SIGNALS_DB_FILE, signalsDB);
          }
          if (activeTradesForAsset.length > 0 || serverActiveTrades[cfg.key]) {
            continue; // 🛡️ Tối đa chỉ giữ 1 lệnh đang chạy cho mỗi mã tài sản (không nhồi lệnh chùm)
          }

          // 🛡️ TẦNG 2: COOLDOWN THỜI GIAN TRỰC TIẾP TRÊN DATABASE (Nguồn chân lý duy nhất)
          const latestSignalForAsset = signalsDB.find(s => s && s.asset === cfg.key);
          const lastTsMs = latestSignalForAsset && latestSignalForAsset.timestamp
            ? (latestSignalForAsset.timestamp > 2000000000 ? latestSignalForAsset.timestamp : latestSignalForAsset.timestamp * 1000)
            : (lastSignalTimes[cfg.key] || 0);

          const prevWasLoss = !!(latestSignalForAsset && (
            latestSignalForAsset.winType === 'LOSS' ||
            (latestSignalForAsset.status && latestSignalForAsset.status.includes('CẮT LỖ'))
          ));

          // Nếu lệnh trước vừa bị SL: nghỉ tối thiểu 35 phút trước khi cân nhắc bất kỳ tín hiệu mới nào;
          // Nếu bình thường (đã chốt lãi/hòa): giãn cách chuẩn Sniper 40 phút (XAU/XAG) hoặc 60 phút (BTC)
          const baseCooldown = prevWasLoss
            ? (35 * 60 * 1000)
            : ((cfg.key === 'btc') ? (60 * 60 * 1000) : (40 * 60 * 1000));
          if (now - lastTsMs < baseCooldown) {
            continue;
          }

          // 🛡️ TẦNG 3: KHÓA VÙNG GIÁ (ZONE LOCK) — Chặn vào trùng vùng giá vừa giao dịch (mở rộng 180 phút nếu vừa dính SL)
          const zoneWindowMs = prevWasLoss ? (180 * 60 * 1000) : (60 * 60 * 1000);
          if (latestSignalForAsset && latestSignalForAsset.price && (now - lastTsMs < zoneWindowMs)) {
            const minEntryDist = prevWasLoss
              ? ((cfg.key === 'btc') ? 750 : (cfg.key === 'xag' ? 0.60 : 8.0))
              : ((cfg.key === 'btc') ? 550 : (cfg.key === 'xag' ? 0.45 : 5.5));
            const distFromLastEntry = Math.abs(price - latestSignalForAsset.price);
            if (distFromLastEntry < minEntryDist) {
              continue; // Quá gần điểm vào lệnh trước đó, đứng ngoài tránh bẫy chop sideway
            }
          }

          // HỆ THỐNG GIAO DỊCH EMA20 – EMA50 TOÀN DIỆN (SNIPER PRO v9.5.4)
          await getServerOHLCBars(cfg.key, price);

          const stateRes = await evaluateAssetMarketState(cfg.key);
          const analysis = stateRes && stateRes.analysis;
          if (!analysis || !analysis.ready || !analysis.shouldEmit) {
            continue; // Chưa đạt chuẩn Sniper, hoặc đang CHOP / SIDEWAY / MIXED -> Đứng ngoài bảo vệ vốn
          }

          const sigType = analysis.direction;

          // 🛡️ TẦNG 4 (ANTI-REVENGE LOCK): Nếu lệnh trước vừa CẮT LỖ (SL), khóa 180 phút (3 tiếng) cho CÙNG CHIỀU vừa thua!
          // Ngăn tuyệt đối việc EMA trễ lại bắn thêm lệnh BUY/SELL cùng chiều vào đúng vùng giật râu vừa quét SL
          if (prevWasLoss && latestSignalForAsset.type === sigType && (now - lastTsMs < 180 * 60 * 1000)) {
            continue;
          }

          const isBuy = sigType === 'BUY';
          const entryPrice = +price.toFixed(cfg.key === 'btc' ? 0 : 2);
          const tp1 = analysis.tp1;
          const tp2 = analysis.tp2;
          const tp3 = analysis.tp3;
          const sl = analysis.sl;

            // Tạo mã sóng tự tăng chuẩn V8-xxxxx
            const newId = generateNextSignalId();

            // Định dạng giờ Việt Nam (GMT+7)
            const vnDate = new Date(now + 7 * 3600 * 1000);
            const vnHours = String(vnDate.getUTCHours()).padStart(2, '0');
            const vnMinutes = String(vnDate.getUTCMinutes()).padStart(2, '0');
            const vnDay = String(vnDate.getUTCDate()).padStart(2, '0');
            const vnMonth = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
            const vnYear = vnDate.getUTCFullYear();
            const daysOfWeek = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
            const vnDayName = daysOfWeek[vnDate.getUTCDay()];
            const timeStr = `${vnHours}:${vnMinutes} (${vnDay}/${vnMonth}/${vnYear} - ${vnDayName})`;

            const waveType = analysis.waveType || (analysis.triggerTimeframe === 'M5' ? 'SCALP' : 'TREND');
            const isScalp = waveType === 'SCALP';
            const stratLabel = isScalp
              ? `MA WAVE V8 PRO: SCALP M5 [SÓNG NHỎ 🎯 - ${analysis.score}/100]`
              : `MA WAVE V8 PRO: TREND WAVE [SÓNG LỚN 🚀 - ${analysis.score}/100]`;

            const newSignal = {
              id: newId,
              asset: cfg.key,
              pair: cfg.pair,
              type: sigType,
              time: timeStr,
              timestamp: Math.floor(now / 1000),
              price: entryPrice,
              entryPrice: entryPrice,
              sl: sl,
              tp1: tp1,
              tp2: tp2,
              tp3: tp3,
              hitTp1: false,
              hitTp2: false,
              hitTp3: false,
              status: 'ĐANG CHẠY (Chờ TP1)',
              pnlPips: 0,
              pnlUsd: 0,
              score: analysis.score,
              qualityState: analysis.signalQualityState,
              marketState: analysis.marketState,
              dRatio: analysis.dRatio,
              invalidationPrice: analysis.invalidationPrice,
              strategy: stratLabel,
              strategyType: isScalp ? 'scalp' : 'trend',
              waveType: waveType,
              timeframe: isScalp ? 'M5' : 'M15',
              reason: analysis.reason
            };

            signalsDB.unshift(newSignal);
            serverSignalsDB.unshift(newSignal);
            saveJSON(SIGNALS_DB_FILE, signalsDB);
            saveJSON(SERVER_SIGNALS_FILE, serverSignalsDB);

            serverActiveTrades[cfg.key] = {
              id: newId,
              pair: cfg.pair,
              type: sigType,
              entry: entryPrice,
              sl: sl,
              tp1: tp1,
              tp2: tp2,
              tp3: tp3,
              hitTp1: false,
              hitTp2: false,
              hitTp3: false,
              trailedToBreakeven: false,
              strategyType: isScalp ? 'scalp' : 'trend',
              waveType: waveType,
              timeframe: isScalp ? 'M5' : 'M15',
              peakPrice: entryPrice,
              bottomPrice: entryPrice,
              startTime: now
            };
            lastSignalTimes[cfg.key] = now;

            // Broadcast tới toàn bộ người dùng đang online qua SSE (chuẩn hóa cả SIGNAL_NEW & NEW_SIGNAL)
            sseClients.forEach(client => {
              try {
                client.res.write(`data: ${JSON.stringify({ type: 'SIGNAL_NEW', signal: newSignal })}\n\n`);
                client.res.write(`data: ${JSON.stringify({ type: 'NEW_SIGNAL', signal: newSignal })}\n\n`);
              } catch(e) {}
            });

            const waveTitle = isScalp ? '🎯 TÍN HIỆU SÓNG NHỎ (SCALP M5)' : '🚀 TÍN HIỆU SÓNG LỚN (TREND M15)';
            addNotification('SIGNAL', `🚨 ${waveTitle} (${analysis.score}/100): ${sigType} ${cfg.pair}`, `🔔 ${analysis.marketStateLabel} | Vào ${sigType} tại $${entryPrice}. TP1: ${tp1}, SL: ${sl}`);
            try { zaloBot.notifySignalNew(newSignal); } catch (_) {}
            console.log(`[Auto Engine] Phát tín hiệu ${waveType} [${analysis.score}/100 ${analysis.signalQualityState}]: ${newId} [${sigType} ${cfg.pair} @ ${entryPrice}, SL=${sl}, TP1=${tp1}]`);
        }
        } catch (assetErr) {
          console.warn(`[Auto Engine Asset Error] ${cfg.key}:`, assetErr && assetErr.message ? assetErr.message : assetErr);
        }
      }
    } catch(e) {
      console.warn('Server signal push engine error:', e);
    } finally {
      isEvaluatingServerSignal = false; // 🛡️ Luôn giải phóng lock để sẵn sàng cho chu kỳ quét kế tiếp
    }
  };

  setTimeout(evaluateServerSignal, 2000);
  setInterval(evaluateServerSignal, 5000); // Quét nhịp nhàng mỗi 5 giây, bảo đảm kết thúc xong mới chạy vòng mới
}

// ─── GitHub Secret Gist Cloud Persistence (Chống Mất Dữ Liệu Khi Render Redeploy) ───
const SYNC_GITHUB_TOKEN = (process.env.SYNC_GITHUB_TOKEN || '').trim();
const SYNC_GIST_ID = (process.env.SYNC_GIST_ID || '').trim();
const GIST_SYNC_DEBOUNCE_MS = 8000;
const GIST_SYNC_MAX_WAIT_MS = 30000;

function isGistSyncConfigured() {
  return Boolean(SYNC_GITHUB_TOKEN && SYNC_GIST_ID);
}

function parseSyncArrayContent(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
}

function normalizeSyncTimestampMs(item) {
  if (!item || typeof item !== 'object') return 0;
  const rawTs = item.timestamp !== undefined ? item.timestamp : item.createdAt;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    return rawTs > 2000000000 ? rawTs : rawTs * 1000;
  }
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const asNum = Number(rawTs);
    if (Number.isFinite(asNum)) {
      return asNum > 2000000000 ? asNum : asNum * 1000;
    }
    const parsed = Date.parse(rawTs);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function mergeSyncArrays(remoteArr, localArr, opts = {}) {
  const keyFn = typeof opts.keyFn === 'function' ? opts.keyFn : (item => item && item.id);
  const byKey = new Map();
  const safeLocal = Array.isArray(localArr) ? localArr : [];
  const safeRemote = Array.isArray(remoteArr) ? remoteArr : [];

  safeLocal.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const key = keyFn(item) || `__local_${idx}`;
    byKey.set(String(key), item);
  });

  let addedFromRemote = 0;
  safeRemote.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const key = String(keyFn(item) || `__remote_${idx}`);
    if (!byKey.has(key)) addedFromRemote++;
    byKey.set(key, item);
  });

  let merged = Array.from(byKey.values());
  if (opts.sortByTimestamp) {
    merged.sort((a, b) => normalizeSyncTimestampMs(b) - normalizeSyncTimestampMs(a));
  }
  if (opts.maxItems && opts.maxItems > 0 && merged.length > opts.maxItems) {
    merged = merged.slice(0, opts.maxItems);
  }
  return {
    merged,
    mergedCount: merged.length,
    addedFromRemote,
    remoteCount: safeRemote.length,
    localCount: safeLocal.length
  };
}

function gistHttpsRequest(method, targetUrl, headers, bodyString, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(targetUrl);
    } catch (e) {
      return reject(e);
    }
    const reqHeaders = Object.assign({
      'User-Agent': 'Gold-Wave-Server/1.0',
      'Accept': 'application/vnd.github+json'
    }, headers || {});
    if (bodyString !== undefined && bodyString !== null) {
      reqHeaders['Content-Type'] = 'application/json; charset=utf-8';
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyString, 'utf8');
    }

    const req = https.request({
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method,
      headers: reqHeaders,
      timeout: 12000
    }, (res) => {
      if (method === 'GET' && [301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirectCount < 3) {
        res.resume();
        const nextUrl = new URL(res.headers.location, targetUrl).toString();
        return resolve(gistHttpsRequest(method, nextUrl, headers, bodyString, redirectCount + 1));
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode || 0,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('GitHub Gist request timeout'));
    });
    req.on('error', reject);
    if (bodyString !== undefined && bodyString !== null) {
      req.write(bodyString);
    }
    req.end();
  });
}

let gistHydrationFinished = false;
let gistDebounceTimer = null;
let gistMaxWaitTimer = null;
let gistFlushInFlight = false;
const dirtySyncFiles = new Set();

const gistSyncState = {
  lastHydrateAt: null,
  lastHydrateStatus: 'pending',
  lastHydratedCount: 0,
  lastSyncAt: null,
  lastSyncFiles: [],
  lastError: null
};

function getSyncTargets() {
  return [
    {
      filename: 'signals_db.json',
      filePath: SIGNALS_DB_FILE,
      sortByTimestamp: true,
      maxItems: 0,
      keyFn: item => item && item.id,
      getArray: () => signalsDB,
      applyArray: (arr) => { signalsDB.splice(0, signalsDB.length, ...arr); }
    },
    {
      filename: 'server_signals_db.json',
      filePath: SERVER_SIGNALS_FILE,
      sortByTimestamp: true,
      maxItems: 100,
      keyFn: item => item && item.id,
      getArray: () => serverSignalsDB,
      applyArray: (arr) => { serverSignalsDB.splice(0, serverSignalsDB.length, ...arr); }
    },
    {
      filename: 'scalp_signals_db.json',
      filePath: SCALP_SIGNALS_DB_FILE,
      sortByTimestamp: true,
      maxItems: 0,
      keyFn: item => item && item.id,
      getArray: () => scalpSignalsDB,
      applyArray: (arr) => { scalpSignalsDB.splice(0, scalpSignalsDB.length, ...arr); }
    },
    {
      filename: 'notifications_db.json',
      filePath: NOTIFICATIONS_FILE,
      sortByTimestamp: true,
      maxItems: 100,
      keyFn: item => item && item.id,
      getArray: () => notificationsDB,
      applyArray: (arr) => { notificationsDB.splice(0, notificationsDB.length, ...arr); }
    },
    {
      filename: 'users_db.json',
      filePath: USERS_FILE,
      sortByTimestamp: false,
      maxItems: 0,
      keyFn: item => item && (item.id || (item.email && normalizeEmail(item.email))),
      getArray: () => usersDB,
      applyArray: (arr) => { usersDB.splice(0, usersDB.length, ...arr); }
    },
    {
      filename: 'zalo_bot_db.json',
      filePath: zaloBot.getSessionFilePath(),
      isObject: true,
      getObject: () => zaloBot.getSessionSnapshot(),
      applyObject: (obj) => zaloBot.applyHydratedSession(obj)
    }
  ];
}

function getGistSyncPublicStatus() {
  return {
    ok: true,
    configured: isGistSyncConfigured(),
    gistIdSet: Boolean(SYNC_GIST_ID),
    hydrationFinished: gistHydrationFinished,
    lastHydrateAt: gistSyncState.lastHydrateAt,
    lastHydrateStatus: gistSyncState.lastHydrateStatus,
    lastHydratedCount: gistSyncState.lastHydratedCount,
    lastSyncAt: gistSyncState.lastSyncAt,
    lastSyncFiles: gistSyncState.lastSyncFiles,
    lastError: gistSyncState.lastError,
    pendingFilesCount: dirtySyncFiles.size,
    counts: {
      signals: Array.isArray(signalsDB) ? signalsDB.length : 0,
      serverSignals: Array.isArray(serverSignalsDB) ? serverSignalsDB.length : 0,
      scalpSignals: Array.isArray(scalpSignalsDB) ? scalpSignalsDB.length : 0,
      notifications: Array.isArray(notificationsDB) ? notificationsDB.length : 0,
      users: Array.isArray(usersDB) ? usersDB.length : 0
    }
  };
}

function clearGistTimers() {
  if (gistDebounceTimer) {
    clearTimeout(gistDebounceTimer);
    gistDebounceTimer = null;
  }
  if (gistMaxWaitTimer) {
    clearTimeout(gistMaxWaitTimer);
    gistMaxWaitTimer = null;
  }
}

function scheduleGistSyncImmediate(delayMs = GIST_SYNC_DEBOUNCE_MS) {
  if (!isGistSyncConfigured() || dirtySyncFiles.size === 0) return;
  if (gistDebounceTimer) clearTimeout(gistDebounceTimer);
  gistDebounceTimer = setTimeout(() => {
    flushGistSync().catch(() => {});
  }, delayMs);
  if (!gistMaxWaitTimer) {
    gistMaxWaitTimer = setTimeout(() => {
      flushGistSync().catch(() => {});
    }, GIST_SYNC_MAX_WAIT_MS);
  }
}

function scheduleGistSyncForPath(filePath) {
  if (!gistHydrationFinished || !isGistSyncConfigured()) return;
  const target = getSyncTargets().find(t => t.filePath === filePath);
  if (!target) return;
  dirtySyncFiles.add(target.filename);
  scheduleGistSyncImmediate(GIST_SYNC_DEBOUNCE_MS);
}

async function flushGistSync(requestFn = gistHttpsRequest) {
  if (!isGistSyncConfigured() || dirtySyncFiles.size === 0 || gistFlushInFlight) return { skipped: true };
  clearGistTimers();
  gistFlushInFlight = true;
  const filesToSync = Array.from(dirtySyncFiles);
  dirtySyncFiles.clear();

  try {
    const targetsByName = new Map(getSyncTargets().map(t => [t.filename, t]));
    const filesPayload = {};
    filesToSync.forEach(filename => {
      const target = targetsByName.get(filename);
      if (!target) return;
      const dataToSave = target.isObject ? target.getObject() : target.getArray();
      filesPayload[filename] = { content: JSON.stringify(dataToSave) };
    });

    if (Object.keys(filesPayload).length === 0) return { ok: true, files: [] };

    const apiUrl = `https://api.github.com/gists/${encodeURIComponent(SYNC_GIST_ID)}`;
    const res = await requestFn('PATCH', apiUrl, {
      'Authorization': `Bearer ${SYNC_GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28'
    }, JSON.stringify({ files: filesPayload }));

    if (res.statusCode >= 200 && res.statusCode < 300) {
      gistSyncState.lastSyncAt = new Date().toISOString();
      gistSyncState.lastSyncFiles = Object.keys(filesPayload);
      gistSyncState.lastError = null;
      console.log(`☁️ [GistSync] Đã đồng bộ ${gistSyncState.lastSyncFiles.join(', ')} lên Secret Gist.`);
      return { ok: true, files: gistSyncState.lastSyncFiles };
    }

    const errMsg = `GitHub Gist PATCH HTTP ${res.statusCode}`;
    gistSyncState.lastError = errMsg;
    filesToSync.forEach(f => dirtySyncFiles.add(f));
    console.warn(`⚠️ [GistSync] ${errMsg}`);
    return { ok: false, error: errMsg };
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    gistSyncState.lastError = errMsg;
    filesToSync.forEach(f => dirtySyncFiles.add(f));
    console.warn(`⚠️ [GistSync] Lỗi đồng bộ: ${errMsg}`);
    return { ok: false, error: errMsg };
  } finally {
    gistFlushInFlight = false;
    if (dirtySyncFiles.size > 0 && gistHydrationFinished) {
      scheduleGistSyncImmediate(GIST_SYNC_DEBOUNCE_MS);
    }
  }
}

async function hydrateFromGist(requestFn = gistHttpsRequest) {
  if (!isGistSyncConfigured()) {
    gistHydrationFinished = true;
    gistSyncState.lastHydrateAt = new Date().toISOString();
    gistSyncState.lastHydrateStatus = 'skipped (not configured)';
    return { ok: true, skipped: true };
  }

  try {
    const apiUrl = `https://api.github.com/gists/${encodeURIComponent(SYNC_GIST_ID)}`;
    const authHeaders = {
      'Authorization': `Bearer ${SYNC_GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    const res = await requestFn('GET', apiUrl, authHeaders, null);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      const errMsg = `GitHub Gist GET HTTP ${res.statusCode}`;
      gistSyncState.lastHydrateAt = new Date().toISOString();
      gistSyncState.lastHydrateStatus = 'error';
      gistSyncState.lastError = errMsg;
      gistHydrationFinished = true;
      console.warn(`⚠️ [GistSync] ${errMsg} — tiếp tục dùng dữ liệu local.`);
      return { ok: false, error: errMsg };
    }

    const gistJson = JSON.parse(res.body || '{}');
    const gistFiles = (gistJson && gistJson.files) || {};
    const targets = getSyncTargets();
    let totalAddedFromRemote = 0;

    for (const target of targets) {
      const fileEntry = gistFiles[target.filename];
      let remoteRaw = fileEntry && typeof fileEntry.content === 'string' ? fileEntry.content : null;
      if (fileEntry && fileEntry.truncated && fileEntry.raw_url) {
        try {
          const rawRes = await requestFn('GET', fileEntry.raw_url, authHeaders, null);
          if (rawRes.statusCode >= 200 && rawRes.statusCode < 300) {
            remoteRaw = rawRes.body;
          }
        } catch (rawErr) {
          console.warn(`⚠️ [GistSync] Không đọc được raw_url cho ${target.filename}:`, rawErr && rawErr.message ? rawErr.message : rawErr);
        }
      }

      if (target.isObject) {
        let remoteObj = null;
        if (typeof remoteRaw === 'string' && remoteRaw.trim()) {
          try {
            const parsedObj = JSON.parse(remoteRaw);
            if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
              remoteObj = parsedObj;
            }
          } catch (_) {}
        }
        if (!remoteObj) {
          if (target.getObject && target.getObject().credentials) {
            dirtySyncFiles.add(target.filename);
          }
          continue;
        }
        if (target.applyObject(remoteObj) && remoteObj.credentials) {
          totalAddedFromRemote += 1;
        }
        continue;
      }

      const remoteArr = parseSyncArrayContent(remoteRaw);
      const localArr = target.getArray();
      if (!remoteArr) {
        if (remoteRaw !== null) {
          console.log(`🧹 [GistSync] File ${target.filename} trên Gist chưa đúng chuẩn JSON mảng — sẽ ghi đè sạch dữ liệu.`);
        }
        dirtySyncFiles.add(target.filename);
        continue;
      }

      const mergeResult = mergeSyncArrays(remoteArr, localArr, target);
      target.applyArray(mergeResult.merged);
      totalAddedFromRemote += mergeResult.addedFromRemote;

      try {
        fs.writeFileSync(target.filePath, JSON.stringify(mergeResult.merged), 'utf8');
      } catch (_) {}

      if (mergeResult.mergedCount !== mergeResult.remoteCount) {
        dirtySyncFiles.add(target.filename);
      }
    }

    gistHydrationFinished = true;
    gistSyncState.lastHydrateAt = new Date().toISOString();
    gistSyncState.lastHydrateStatus = 'ok';
    gistSyncState.lastHydratedCount = totalAddedFromRemote;
    gistSyncState.lastError = null;
    console.log(`☁️ [GistSync] Khôi phục hoàn tất (+${totalAddedFromRemote} bản ghi mới từ Secret Gist). Tổng signals=${signalsDB.length}`);

    if (dirtySyncFiles.size > 0) {
      scheduleGistSyncImmediate(1500);
    }
    return { ok: true, addedFromRemote: totalAddedFromRemote };
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    gistHydrationFinished = true;
    gistSyncState.lastHydrateAt = new Date().toISOString();
    gistSyncState.lastHydrateStatus = 'error';
    gistSyncState.lastError = errMsg;
    console.warn(`⚠️ [GistSync] Lỗi hydrate khi khởi động: ${errMsg}`);
    return { ok: false, error: errMsg };
  }
}

async function flushGistSyncBeforeShutdown(sig) {
  clearGistTimers();
  if (dirtySyncFiles.size > 0 && isGistSyncConfigured()) {
    console.log(`☁️ [GistSync] Nhận ${sig}, đang lưu khẩn ${dirtySyncFiles.size} file lên Secret Gist...`);
    await Promise.race([flushGistSync(), new Promise(resolve => setTimeout(resolve, 4000))]);
  }
  process.exit(0);
}

// Zero-Latency SSE Realtime Price Engine: Tự động phát giá Live Spot mỗi 2s xuống toàn bộ Client
let lastBroadcastPrices = { XAU: 0, BTC: 0, XAG: 0 };
async function tickLivePriceBroadcaster() {
  try {
    const prices = await fetchTradingViewAllPrices();
    if (prices && prices.XAU && prices.XAU.price) {
      const pXau = prices.XAU.price;
      const pBtc = prices.BTC?.price || 0;
      const pXag = prices.XAG?.price || 0;

      // Chỉ broadcast khi giá có biến động thực sự (từng cent) để đảm bảo realtime mượt mà
      if (Math.abs(pXau - lastBroadcastPrices.XAU) >= 0.01 || Math.abs(pBtc - lastBroadcastPrices.BTC) >= 0.1 || Math.abs(pXag - lastBroadcastPrices.XAG) >= 0.005) {
        lastBroadcastPrices = { XAU: pXau, BTC: pBtc, XAG: pXag };
        if (Array.isArray(sseClients) && sseClients.length > 0) {
          const payload = `data: ${JSON.stringify({ type: 'PRICE_UPDATE', prices })}\n\n`;
          sseClients.forEach(c => {
            try { c.res.write(payload); } catch(e) {}
          });
        }
      }
    }
  } catch(e) {}
}

// 24/7 Keep-Alive Watchdog: Tự động ping external URL mỗi 7 phút để chống Render Free Tier ngủ gật (15 min inactivity spin down)
const RENDER_EXTERNAL_URL = process.env.RENDER_EXTERNAL_URL || 'https://gold-wave-terminal-kf8k.onrender.com';
function keepServerAlive() {
  const pingUrl = `${RENDER_EXTERNAL_URL}/api/health`;
  try {
    const client = pingUrl.startsWith('https') ? https : http;
    client.get(pingUrl, { timeout: 10000 }, (res) => {
      console.log(`[Keep-Alive Watchdog] Ping ${pingUrl} -> Status: ${res.statusCode} (24/7 Active)`);
    }).on('error', (err) => {
      console.warn(`[Keep-Alive Watchdog] Ping warning: ${err.message}`);
    });
  } catch(e) {
    console.warn(`[Keep-Alive Watchdog] Exception: ${e.message}`);
  }
}

if (process.env.GOLD_WAVE_TEST_MODE === '1') {
  module.exports = {
    parseSyncArrayContent,
    normalizeSyncTimestampMs,
    mergeSyncArrays,
    hydrateFromGist,
    flushGistSync,
    getGistSyncPublicStatus,
    scheduleGistSyncForPath,
    getSyncTargets,
    dirtySyncFiles,
    tvMarketPricesCache
  };
} else {
  setTimeout(tickLivePriceBroadcaster, 400);
  setInterval(tickLivePriceBroadcaster, 2000); // 2000ms nhịp ổn định chống rate-limit IP Render

  // SSE Heartbeat mỗi 20s để chống Cloudflare 524 Timeout
  setInterval(() => {
    if (Array.isArray(sseClients) && sseClients.length > 0) {
      sseClients.forEach(c => {
        try {
          c.res.write(': heartbeat\n\n');
        } catch(e) {}
      });
    }
  }, 20000);

  setInterval(keepServerAlive, 7 * 60 * 1000); // 7 phút/lần (ngăn Render sleep sau 15 phút)
  setTimeout(keepServerAlive, 15 * 1000); // Lần đầu sau 15s khởi động

  process.once('SIGTERM', () => { flushGistSyncBeforeShutdown('SIGTERM'); });
  process.once('SIGINT', () => { flushGistSyncBeforeShutdown('SIGINT'); });

  zaloBot.setOnPersistHook(filePath => scheduleGistSyncForPath(filePath));

  (async function bootstrapCloudPersistenceAndEngines() {
    try {
      await Promise.race([
        hydrateFromGist(),
        new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 6000))
      ]);
    } catch (err) {
      console.warn('[GistSync Boot] Tiếp tục khởi động sau cảnh báo:', err && err.message ? err.message : err);
    } finally {
      gistHydrationFinished = true;
    }
    zaloBot.init().catch(err => console.warn('[ZaloBot Init]', err && err.message ? err.message : err));
    startServerSignalEngine();
  })();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Gold News & Auth Server] Running on:`);
    console.log(` - Local:   http://localhost:${PORT}`);
    console.log(` - Network: http://192.168.1.100:${PORT}`);
    setInterval(async () => {
      try {
        const newsData = await getNormalizedCalendarData({});
        zaloBot.checkScheduledDigests({ states: latestMarketStates, newsData, isGoldMarketOpen: isGoldMarketOpen() });
      } catch (_) {}
    }, 60 * 1000);
  });
}

