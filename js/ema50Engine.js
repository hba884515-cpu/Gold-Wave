/**
 * EMA20 – EMA50 MARKET STATE ENGINE (MA WAVE V8 PRO v9.2.0)
 * Triển khai toàn diện Hệ thống giao dịch EMA20 – EMA50:
 * - 5 Trạng thái thị trường: UPTREND, DOWNTREND, PULLBACK, SIDEWAY, CHOP
 * - Bộ lọc chống nhiễu ATR: D = |EMA20 - EMA50| / ATR(14)
 * - Phân biệt hồi nông (EMA20), hồi sâu khỏe (EMA50 Case A), suy yếu (Case B), đảo chiều (Case C)
 * - Cấu trúc HH/HL, LH/LL, BOS, CHoCH
 * - Kiểm tra 5 điều kiện sau giao cắt EMA20/EMA50 (chống giao cắt giả)
 * - Bộ lọc chống đu đỉnh / đu đáy (Anti-Overextended)
 * - Bảng chấm điểm 100 điểm (WAIT <40, WATCH 40-59, SETUP 60-74, CONFIRMED 75-89, STRONG SETUP 90-100)
 * - Quản lý SL theo cấu trúc Swing + đệm ATR
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.EMA50Engine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function calculateEMAArray(bars, period) {
    const out = new Array(bars.length).fill(null);
    if (!bars || bars.length < period) return out;
    const k = 2 / (period + 1);
    let sum = 0;
    for (let i = 0; i < period; i++) {
      sum += Number(bars[i].close);
    }
    let prev = sum / period;
    out[period - 1] = prev;
    for (let i = period; i < bars.length; i++) {
      prev = (Number(bars[i].close) - prev) * k + prev;
      out[i] = prev;
    }
    return out;
  }

  function calculateATRArray(bars, period = 14) {
    const out = new Array(bars.length).fill(null);
    if (!bars || bars.length < period + 1) return out;
    const tr = new Array(bars.length).fill(0);
    tr[0] = Number(bars[0].high) - Number(bars[0].low);
    for (let i = 1; i < bars.length; i++) {
      const h = Number(bars[i].high);
      const l = Number(bars[i].low);
      const pc = Number(bars[i - 1].close);
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    let sum = 0;
    for (let i = 0; i < period; i++) sum += tr[i];
    let prevAtr = sum / period;
    out[period - 1] = prevAtr;
    for (let i = period; i < bars.length; i++) {
      prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
      out[i] = prevAtr;
    }
    return out;
  }

  function calculateRSIArray(bars, period = 14) {
    const out = new Array(bars.length).fill(50);
    if (!bars || bars.length < period + 1) return out;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = Number(bars[i].close) - Number(bars[i - 1].close);
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    out[period] = avgLoss === 0 ? 100 : +(100 - (100 / (1 + (avgGain / avgLoss)))).toFixed(1);
    for (let i = period + 1; i < bars.length; i++) {
      const diff = Number(bars[i].close) - Number(bars[i - 1].close);
      const g = diff >= 0 ? diff : 0;
      const l = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + g) / period;
      avgLoss = (avgLoss * (period - 1) + l) / period;
      out[i] = avgLoss === 0 ? 100 : +(100 - (100 / (1 + (avgGain / avgLoss)))).toFixed(1);
    }
    return out;
  }

  function calculateSupertrend(bars, period = 10, multiplier = 3.0) {
    const out = new Array(bars ? bars.length : 0).fill(null);
    if (!bars || bars.length < period + 2) return out;

    const atrArr = calculateATRArray(bars, period);
    let prevFinalUpper = null;
    let prevFinalLower = null;
    let prevDir = 1;

    for (let i = 0; i < bars.length; i++) {
      const atr = atrArr[i];
      if (atr === null || atr === undefined || isNaN(atr)) continue;

      const b = bars[i];
      const hl2 = (Number(b.high) + Number(b.low)) / 2;
      const basicUpper = hl2 + multiplier * atr;
      const basicLower = hl2 - multiplier * atr;

      if (prevFinalUpper === null || prevFinalLower === null) {
        prevFinalUpper = basicUpper;
        prevFinalLower = basicLower;
        prevDir = Number(b.close) >= hl2 ? 1 : -1;
        out[i] = {
          time: b.time,
          value: prevDir === 1 ? prevFinalLower : prevFinalUpper,
          dir: prevDir,
          flipped: false,
          finalUpper: prevFinalUpper,
          finalLower: prevFinalLower
        };
        continue;
      }

      const prevClose = Number(bars[i - 1].close);
      const finalUpper = (basicUpper < prevFinalUpper || prevClose > prevFinalUpper) ? basicUpper : prevFinalUpper;
      const finalLower = (basicLower > prevFinalLower || prevClose < prevFinalLower) ? basicLower : prevFinalLower;

      let dir = prevDir;
      if (prevDir === -1 && Number(b.close) > prevFinalUpper) {
        dir = 1;
      } else if (prevDir === 1 && Number(b.close) < prevFinalLower) {
        dir = -1;
      }

      const flipped = dir !== prevDir;
      const val = dir === 1 ? finalLower : finalUpper;

      out[i] = {
        time: b.time,
        value: val,
        dir,
        flipped,
        finalUpper,
        finalLower
      };

      prevFinalUpper = finalUpper;
      prevFinalLower = finalLower;
      prevDir = dir;
    }

    return out;
  }

  function extractSwings(bars, endIdx, pivotLen = 3) {
    const swingHighs = [];
    const swingLows = [];
    const maxCenter = Math.min(endIdx - pivotLen, bars.length - 1 - pivotLen);
    for (let i = pivotLen; i <= maxCenter; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = 1; j <= pivotLen; j++) {
        if (bars[i].high <= bars[i - j].high || bars[i].high < bars[i + j].high) {
          isHigh = false;
        }
        if (bars[i].low >= bars[i - j].low || bars[i].low > bars[i + j].low) {
          isLow = false;
        }
      }
      if (isHigh) swingHighs.push({ idx: i, price: Number(bars[i].high), time: bars[i].time });
      if (isLow) swingLows.push({ idx: i, price: Number(bars[i].low), time: bars[i].time });
    }
    return { swingHighs, swingLows };
  }

  function detectStructure(bars, idx, pivotLen = 3) {
    const { swingHighs, swingLows } = extractSwings(bars, idx, pivotLen);
    const lastHigh = swingHighs.length >= 1 ? swingHighs[swingHighs.length - 1] : null;
    const prevHigh = swingHighs.length >= 2 ? swingHighs[swingHighs.length - 2] : null;
    const lastLow = swingLows.length >= 1 ? swingLows[swingLows.length - 1] : null;
    const prevLow = swingLows.length >= 2 ? swingLows[swingLows.length - 2] : null;

    const close = Number(bars[idx].close);
    let label = 'NEUTRAL';
    let bos = null;
    let choch = null;

    if (lastHigh && prevHigh && lastLow && prevLow) {
      const hh = lastHigh.price > prevHigh.price;
      const hl = lastLow.price > prevLow.price;
      const lh = lastHigh.price < prevHigh.price;
      const ll = lastLow.price < prevLow.price;

      if (hh && hl) {
        label = 'HH/HL';
        if (close > lastHigh.price) bos = 'BOS_BULL';
        if (close < lastLow.price) choch = 'CHOCH_BEAR';
      } else if (lh && ll) {
        label = 'LH/LL';
        if (close < lastLow.price) bos = 'BOS_BEAR';
        if (close > lastHigh.price) choch = 'CHOCH_BULL';
      } else if (hl && close > prevHigh.price) {
        label = 'HH/HL';
        bos = 'BOS_BULL';
      } else if (lh && close < prevLow.price) {
        label = 'LH/LL';
        bos = 'BOS_BEAR';
      } else {
        label = 'MIXED';
      }
    } else if (lastHigh && lastLow) {
      if (close > lastHigh.price) bos = 'BOS_BULL';
      else if (close < lastLow.price) bos = 'BOS_BEAR';
    }

    return {
      label,
      bos,
      choch,
      lastSwingHigh: lastHigh ? lastHigh.price : null,
      prevSwingHigh: prevHigh ? prevHigh.price : null,
      lastSwingLow: lastLow ? lastLow.price : null,
      prevSwingLow: prevLow ? prevLow.price : null
    };
  }

  function getAssetConfig(asset, waveType) {
    const key = String(asset || 'xau').toLowerCase();
    const isScalp = String(waveType || '').toUpperCase() === 'SCALP';
    
    // Phát hiện phiên giao dịch theo giờ VN (GMT+7) để tối ưu độ nhạy TP/SL:
    // Phiên Á (06:00 - 13:59 VN): Biên độ êm, TP1 tinh gọn để cắn mượt mà
    // Phiên Âu & Mỹ (14:00 - 23:59 VN): Biên độ mạnh, TP gồng rộng
    const nowUtcMs = Date.now();
    const vnHour = new Date(nowUtcMs + 7 * 3600000).getUTCHours();
    const isAsianSession = (vnHour >= 6 && vnHour < 14);

    if (key === 'btc') {
      if (isScalp) {
        return {
          key: 'btc',
          decimals: 0,
          defaultAtr: 280,
          minD: 0.30,
          minBoxWidth: 700,
          minSl: isAsianSession ? 450 : 520,
          maxSl: isAsianSession ? 650 : 720,
          defaultSl: isAsianSession ? 550 : 600,
          minTp1: isAsianSession ? 600 : 680,
          maxTp1: isAsianSession ? 750 : 850,
          minTp2: isAsianSession ? 1250 : 1400,
          minTp3: isAsianSession ? 2000 : 2200,
          maxStretchAtr: isAsianSession ? 1.45 : 1.60,
          session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
          waveType: 'SCALP'
        };
      }
      return {
        key: 'btc',
        decimals: 0,
        defaultAtr: 280,
        minD: 0.35,
        minBoxWidth: 1100,
        minSl: isAsianSession ? 520 : 580,
        maxSl: isAsianSession ? 720 : 800,
        defaultSl: isAsianSession ? 600 : 680,
        minTp1: isAsianSession ? 650 : 720,
        maxTp1: isAsianSession ? 820 : 900,
        minTp2: isAsianSession ? 1400 : 1600,
        minTp3: isAsianSession ? 2200 : 2500,
        maxStretchAtr: isAsianSession ? 1.45 : 1.60,
        session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
        waveType: 'TREND'
      };
    }
    if (key === 'xag') {
      if (isScalp) {
        return {
          key: 'xag',
          decimals: 2,
          defaultAtr: 0.24,
          minD: 0.28,
          minBoxWidth: 0.55,
          minSl: isAsianSession ? 0.34 : 0.38,
          maxSl: isAsianSession ? 0.50 : 0.56,
          defaultSl: isAsianSession ? 0.40 : 0.46,
          minTp1: isAsianSession ? 0.50 : 0.55,
          maxTp1: isAsianSession ? 0.62 : 0.68,
          minTp2: isAsianSession ? 1.00 : 1.15,
          minTp3: isAsianSession ? 1.60 : 1.80,
          maxStretchAtr: isAsianSession ? 1.45 : 1.60,
          session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
          waveType: 'SCALP'
        };
      }
      return {
        key: 'xag',
        decimals: 2,
        defaultAtr: 0.24,
        minD: 0.34,
        minBoxWidth: 0.95,
        minSl: isAsianSession ? 0.38 : 0.42,
        maxSl: isAsianSession ? 0.56 : 0.62,
        defaultSl: isAsianSession ? 0.45 : 0.52,
        minTp1: isAsianSession ? 0.55 : 0.60,
        maxTp1: isAsianSession ? 0.68 : 0.75,
        minTp2: isAsianSession ? 1.15 : 1.25,
        minTp3: isAsianSession ? 1.85 : 2.00,
        maxStretchAtr: isAsianSession ? 1.45 : 1.60,
        session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
        waveType: 'TREND'
      };
    }

    // XAU (Vàng Spot - cân đối SL theo biến động giá ~3700+ nhưng giữ TP1 gọn ~7.2-8.8 giá để tối ưu tỷ lệ Win & kéo SL Dương)
    if (isScalp) {
      return {
        key: 'xau',
        decimals: 2,
        defaultAtr: 8.5,
        minD: 0.30,
        minBoxWidth: 7.5,
        minSl: isAsianSession ? 5.0 : 5.5,
        maxSl: isAsianSession ? 7.5 : 8.5,
        defaultSl: isAsianSession ? 6.0 : 6.8,
        minTp1: isAsianSession ? 6.5 : 7.0,
        maxTp1: isAsianSession ? 7.8 : 8.5,
        minTp2: isAsianSession ? 13.5 : 15.0,
        minTp3: isAsianSession ? 20.5 : 23.0,
        maxStretchAtr: isAsianSession ? 1.45 : 1.60,
        session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
        waveType: 'SCALP'
      };
    }
    return {
      key: 'xau',
      decimals: 2,
      defaultAtr: 9.0,
      minD: 0.36,
      minBoxWidth: 13.0,
      minSl: isAsianSession ? 5.5 : 6.5,
      maxSl: isAsianSession ? 8.5 : 9.5,
      defaultSl: isAsianSession ? 6.8 : 7.8,
      minTp1: isAsianSession ? 7.0 : 7.5,
      maxTp1: isAsianSession ? 8.2 : 8.8,
      minTp2: isAsianSession ? 14.5 : 16.0,
      minTp3: isAsianSession ? 22.0 : 25.0,
      maxStretchAtr: isAsianSession ? 1.45 : 1.60,
      session: isAsianSession ? 'ASIAN' : 'LONDON_NY',
      waveType: 'TREND'
    };
  }

  function summarizeTimeframeBias(tfData, fallbackPrice) {
    if (!tfData) return { dir: 'NEUTRAL', text: 'CHỜ', conflict: false };
    const price = Number(tfData.price || fallbackPrice || 0);
    const e20 = Number(tfData.ema20);
    const e50 = Number(tfData.ema50);
    if (!e20 || !e50 || isNaN(e20) || isNaN(e50)) return { dir: 'NEUTRAL', text: 'CHỜ', conflict: false };

    if (e20 > e50 && price >= e50) return { dir: 'BULL', text: 'TĂNG' };
    if (e20 < e50 && price <= e50) return { dir: 'BEAR', text: 'GIẢM' };
    if (e20 > e50 && price < e50) return { dir: 'WEAK_BULL', text: 'HỒI SÂU' };
    if (e20 < e50 && price > e50) return { dir: 'WEAK_BEAR', text: 'HỒI SÂU' };
    return { dir: 'NEUTRAL', text: 'CHỜ' };
  }

  /**
   * Evaluate closed HTF alignment from optional MTF context:
   * mtfContext = { h1: { price, ema20, ema50 }, m30: {...}, m15: {...}, m5: {...} }
   */
  function evaluateMTFAlignment(direction, mtfContext, currentPrice) {
    if (!mtfContext || (!mtfContext.h1 && !mtfContext.m30 && !mtfContext.m15)) {
      return {
        score: 5,
        alignedCount: 0,
        conflict: false,
        summary: 'MTF: Nến đơn khung',
        tfs: {}
      };
    }
    const h1 = summarizeTimeframeBias(mtfContext.h1, currentPrice);
    const m30 = summarizeTimeframeBias(mtfContext.m30, currentPrice);
    const m15 = summarizeTimeframeBias(mtfContext.m15, currentPrice);
    const m5 = summarizeTimeframeBias(mtfContext.m5, currentPrice);

    const target = direction === 'BUY' ? 'BULL' : 'BEAR';
    const opposite = direction === 'BUY' ? 'BEAR' : 'BULL';

    let aligned = 0;
    if (h1.dir === target) aligned++;
    if (m30.dir === target) aligned++;
    if (m15.dir === target) aligned++;
    if (m5.dir === target) aligned++;

    // Kiểm tra xung đột đa khung (Section 10): H1 ngược hướng với M30 & M15
    const h1Opposing = h1.dir === opposite;
    const h1WeakOpposing = (direction === 'SELL' && h1.dir === 'WEAK_BULL') || (direction === 'BUY' && h1.dir === 'WEAK_BEAR');
    const conflict = h1Opposing && (m30.dir === target || m15.dir === target);

    let score = 0;
    if (aligned === 4) score = 10;
    else if (aligned === 3 && !h1Opposing && !h1WeakOpposing) score = 9;
    else if (aligned === 3 && h1WeakOpposing) score = 5;
    else if (aligned >= 2 && !h1Opposing && !h1WeakOpposing) score = 7;
    else if (conflict) score = 2; // Cảnh báo xung đột H1
    else if (aligned >= 1 && !h1Opposing) score = 4;
    else score = 0;

    const arrow = (d) => (d === 'BULL' ? '↑' : d === 'BEAR' ? '↓' : '→');
    const summary = `H1${arrow(h1.dir)} M30${arrow(m30.dir)} M15${arrow(m15.dir)} M5${arrow(m5.dir)}`;

    return {
      score,
      alignedCount: aligned,
      conflict,
      h1Opposing,
      h1WeakOpposing,
      summary,
      tfs: { h1, m30, m15, m5 }
    };
  }

  /**
   * Main Market State Engine Analysis
   * @param {Array} bars - OHLC bars ordered oldest -> newest [{ time, open, high, low, close }]
   * @param {Object} options - { asset: 'xau'|'btc'|'xag', livePrice, mtfContext, useClosedBar: true }
   */
  function analyze(bars, options = {}) {
    const assetCfg = getAssetConfig(options.asset, options.waveType);
    if (!bars || bars.length < 55) {
      return {
        ready: false,
        marketState: 'WAIT',
        marketStateLabel: 'CHỜ DỮ LIỆU',
        signalQualityState: 'WAIT',
        score: 0,
        direction: null,
        shouldEmit: false,
        reason: 'Chưa đủ dữ liệu nến (tối thiểu 55 nến để tính EMA50)'
      };
    }

    // Sử dụng nến đã đóng gần nhất (bars.length - 2) làm chuẩn xác nhận để tránh tín hiệu nhảy khi nến chưa đóng
    const useClosedBar = options.useClosedBar !== false;
    const evalIdx = useClosedBar && bars.length >= 56 ? bars.length - 2 : bars.length - 1;
    const latestBar = bars[bars.length - 1];
    const bar = bars[evalIdx];
    const prevBar = bars[evalIdx - 1];
    const livePrice = Number(options.livePrice || latestBar.close || bar.close);

    const ema20Arr = calculateEMAArray(bars, 20);
    const ema50Arr = calculateEMAArray(bars, 50);
    const atrArr = calculateATRArray(bars, 14);
    const rsiArr = calculateRSIArray(bars, 14);
    const stArr = calculateSupertrend(bars, 10, 3.0);
    const stClosed = stArr[evalIdx] || null;
    const stLive = stArr[bars.length - 1] || stClosed;
    let stRecentlyFlipped = false;
    for (let k = Math.max(0, evalIdx - 4); k <= evalIdx; k++) {
      if (stArr[k] && stArr[k].flipped) { stRecentlyFlipped = true; break; }
    }

    const rsi = rsiArr[evalIdx] !== null ? rsiArr[evalIdx] : 50;
    const isRsiOverbought = rsi >= 72; // Quá mua cực đoan -> Chặn mua đuổi đỉnh cản
    const isRsiOversold = rsi <= 28;   // Quá bán cực đoan -> Chặn bán đuổi đáy cản

    const ema20 = ema20Arr[evalIdx];
    const prevEma20 = ema20Arr[evalIdx - 1];
    const ema20_3 = ema20Arr[evalIdx - 3];

    const ema50 = ema50Arr[evalIdx];
    const prevEma50 = ema50Arr[evalIdx - 1];
    const ema50_3 = ema50Arr[evalIdx - 3];

    const atr = atrArr[evalIdx] || assetCfg.defaultAtr;
    const prevAtr = atrArr[evalIdx - 3] || atr;

    if (ema20 === null || ema50 === null || ema20_3 === null || ema50_3 === null) {
      return {
        ready: false,
        marketState: 'WAIT',
        marketStateLabel: 'CHỜ DỮ LIỆU',
        signalQualityState: 'WAIT',
        score: 0,
        direction: null,
        shouldEmit: false,
        reason: 'Đang khởi tạo EMA20/EMA50'
      };
    }

    const ema20Slope1 = ema20 - prevEma20;
    const ema20Slope3 = (ema20 - ema20_3) / 3;
    const ema50Slope1 = ema50 - prevEma50;
    const ema50Slope3 = (ema50 - ema50_3) / 3;

    const emaSpread = ema20 - ema50;
    const emaSpreadAbs = Math.abs(emaSpread);
    const prevSpreadAbs = Math.abs(ema20_3 - ema50_3);

    // Công thức chuẩn hóa khoảng cách EMA theo ATR(14): D = |EMA20 - EMA50| / ATR(14)
    const dRatio = atr > 0 ? +(emaSpreadAbs / atr).toFixed(3) : 0;
    const prevDRatio = prevAtr > 0 ? +(prevSpreadAbs / prevAtr).toFixed(3) : dRatio;
    const dExpanding = dRatio > prevDRatio;

    // Cấu trúc thị trường HH/HL hoặc LH/LL
    const structure = detectStructure(bars, evalIdx, 3);

    // Kiểm tra 5 dấu hiệu thị trường nhiễu (CHOP - Section 7)
    let candleColorFlips = 0;
    let priceCrossEma20Count = 0;
    for (let k = Math.max(51, evalIdx - 8); k <= evalIdx; k++) {
      const currDir = bars[k].close >= bars[k].open ? 1 : -1;
      const prevDir = bars[k - 1].close >= bars[k - 1].open ? 1 : -1;
      if (currDir !== prevDir) candleColorFlips++;

      const currAbove = bars[k].close >= (ema20Arr[k] || bars[k].close);
      const prevAbove = bars[k - 1].close >= (ema20Arr[k - 1] || bars[k - 1].close);
      if (currAbove !== prevAbove) priceCrossEma20Count++;
    }

    let emaCrossCount20 = 0;
    let lastCrossIdx = -1;
    let lastCrossType = null;
    for (let k = Math.max(51, evalIdx - 20); k <= evalIdx; k++) {
      const diffCurr = (ema20Arr[k] || 0) - (ema50Arr[k] || 0);
      const diffPrev = (ema20Arr[k - 1] || 0) - (ema50Arr[k - 1] || 0);
      if (diffCurr > 0 && diffPrev <= 0) {
        emaCrossCount20++;
        lastCrossIdx = k;
        lastCrossType = 'GOLDEN';
      } else if (diffCurr < 0 && diffPrev >= 0) {
        emaCrossCount20++;
        lastCrossIdx = k;
        lastCrossType = 'DEATH';
      }
    }

    const bothEmasFlat = Math.abs(ema20Slope3) < atr * 0.08 && Math.abs(ema50Slope3) < atr * 0.06;

    let chopSigns = 0;
    if (candleColorFlips >= 5) chopSigns++;
    if (priceCrossEma20Count >= 4) chopSigns++;
    if (emaCrossCount20 >= 2) chopSigns++;
    if (bothEmasFlat && dRatio < 0.30) chopSigns++;
    if (dRatio < 0.22) chopSigns++;

    const isChop = chopSigns >= 3 || (emaCrossCount20 >= 2 && dRatio < 0.35);

    // Kiểm tra Sideway (SW - Section 6)
    let swTop = -Infinity;
    let swBottom = Infinity;
    for (let k = Math.max(0, evalIdx - 11); k <= evalIdx; k++) {
      if (bars[k].high > swTop) swTop = bars[k].high;
      if (bars[k].low < swBottom) swBottom = bars[k].low;
    }
    const swRange = swTop - swBottom;
    const isSideway = !isChop && bothEmasFlat && dRatio < 0.55 && swRange <= atr * 4.2 && structure.label !== 'HH/HL' && structure.label !== 'LH/LL';

    // Kiểm tra Breakout khỏi Sideway có follow-through
    const isBreakoutUp = isSideway && bar.close > swTop && bar.close > bar.open && ema20Slope1 > 0;
    const isBreakoutDown = isSideway && bar.close < swBottom && bar.close < bar.open && ema20Slope1 < 0;

    // Kiểm tra vị trí giá so với EMA20 (Chống đu đỉnh / đu đáy - Rule 6)
    const distFromEma20 = Math.abs(livePrice - ema20);
    const closedDistFromEma20 = Math.abs(bar.close - ema20);
    const stretchATR = atr > 0 ? +(Math.max(distFromEma20, closedDistFromEma20) / atr).toFixed(2) : 0;
    const overextended = stretchATR > assetCfg.maxStretchAtr;

    // Phát hiện Pullback Nông (EMA20) và Hồi Sâu (EMA50 - Trường hợp A/B/C)
    let recentTouchEma20Buy = false;
    let recentTouchEma20Sell = false;
    let recentTouchEma50Buy = false;
    let recentTouchEma50Sell = false;
    for (let k = Math.max(50, evalIdx - 3); k <= evalIdx; k++) {
      const b = bars[k];
      const e20k = ema20Arr[k];
      const e50k = ema50Arr[k];
      if (b.low <= e20k + atr * 0.25 && b.close >= e50k - atr * 0.2) recentTouchEma20Buy = true;
      if (b.high >= e20k - atr * 0.25 && b.close <= e50k + atr * 0.2) recentTouchEma20Sell = true;
      if (b.low <= e50k + atr * 0.30) recentTouchEma50Buy = true;
      if (b.high >= e50k - atr * 0.30) recentTouchEma50Sell = true;
    }

    // Xác định hướng ứng viên (BUY hay SELL) và chấm điểm 100-point Scoring Model (Section 9)
    function scoreDirection(dir) {
      const isBuy = dir === 'BUY';
      const breakdown = {
        emaOrder: 0,       // /20
        emaSlope: 0,       // /15
        emaDistanceD: 0,   // /10
        structure: 0,      // /20
        emaReaction: 0,    // /15
        candleConfirm: 0,  // /10
        mtfAlignment: 0    // /10
      };

      const emaAligned = isBuy ? (ema20 > ema50) : (ema20 < ema50);
      const ema20Sloped = isBuy ? (ema20Slope1 > 0 && ema20Slope3 > 0) : (ema20Slope1 < 0 && ema20Slope3 < 0);
      const ema50Sloped = isBuy ? (ema50Slope1 > 0 && ema50Slope3 >= -atr * 0.01) : (ema50Slope1 < 0 && ema50Slope3 <= atr * 0.01);

      // Section 8: Kiểm tra giao cắt giả (Nếu vừa cross trong 3 nến gần nhất)
      const barsSinceCross = lastCrossIdx >= 0 ? (evalIdx - lastCrossIdx) : 99;
      let crossGuardPassed = true;
      if (barsSinceCross <= 3 && ((isBuy && lastCrossType === 'GOLDEN') || (!isBuy && lastCrossType === 'DEATH'))) {
        const priceBeyondBoth = isBuy ? (bar.close > ema20 && bar.close > ema50) : (bar.close < ema20 && bar.close < ema50);
        const ema50Turning = isBuy ? (ema50Slope1 >= -atr * 0.015) : (ema50Slope1 <= atr * 0.015);
        const structOK = isBuy ? (structure.label === 'HH/HL' || structure.bos === 'BOS_BULL') : (structure.label === 'LH/LL' || structure.bos === 'BOS_BEAR');
        const heldBeyond50 = isBuy ? (prevBar.close > ema50Arr[evalIdx - 1] && bar.close > ema50) : (prevBar.close < ema50Arr[evalIdx - 1] && bar.close < ema50);
        crossGuardPassed = priceBeyondBoth && ema20Sloped && ema50Turning && structOK && heldBeyond50;
      }

      // 1. EMA20/50 đúng hướng (20 pts)
      if (emaAligned) {
        breakdown.emaOrder = crossGuardPassed ? 20 : 10;
      }

      // 2. Độ dốc hai EMA đồng thuận (15 pts)
      if (ema20Sloped && ema50Sloped) breakdown.emaSlope = 15;
      else if (ema20Sloped) breakdown.emaSlope = 8;
      else if (ema50Sloped) breakdown.emaSlope = 4;

      // 3. Khoảng cách EMA chuẩn hóa ATR: D = |EMA20 - EMA50| / ATR(14) (10 pts)
      if (dRatio >= 0.35 && dRatio <= 2.4) {
        breakdown.emaDistanceD = dExpanding ? 10 : 8;
      } else if ((dRatio >= 0.22 && dRatio < 0.35) || (dRatio > 2.4 && dRatio <= 3.2)) {
        breakdown.emaDistanceD = 5;
      } else {
        breakdown.emaDistanceD = 0;
      }

      // 4. Cấu trúc HH/HL hoặc LH/LL (20 pts)
      const desiredStruct = isBuy ? 'HH/HL' : 'LH/LL';
      const oppositeChoch = isBuy ? 'CHOCH_BEAR' : 'CHOCH_BULL';
      if (structure.choch === oppositeChoch) {
        breakdown.structure = 0; // Đã bị phá cấu trúc -> vô hiệu hóa!
      } else if (structure.label === desiredStruct) {
        breakdown.structure = 20;
      } else if ((isBuy && structure.bos === 'BOS_BULL') || (!isBuy && structure.bos === 'BOS_BEAR')) {
        breakdown.structure = 15;
      } else if (structure.label === 'MIXED' && ((isBuy && structure.lastSwingLow && bar.close > structure.lastSwingLow) || (!isBuy && structure.lastSwingHigh && bar.close < structure.lastSwingHigh))) {
        breakdown.structure = 10;
      }

      // 5. Phản ứng tại EMA20/50 & Chống đu đỉnh/đáy (15 pts)
      const touched20 = isBuy ? recentTouchEma20Buy : recentTouchEma20Sell;
      const touched50 = isBuy ? recentTouchEma50Buy : recentTouchEma50Sell;
      const keyIntact = isBuy
        ? (!structure.lastSwingLow || bar.low >= structure.lastSwingLow - atr * 0.25)
        : (!structure.lastSwingHigh || bar.high <= structure.lastSwingHigh + atr * 0.25);

      if (overextended) {
        breakdown.emaReaction = 0; // Giá quá xa EMA20 -> Chặn đu đỉnh/đáy!
      } else if ((touched20 || (touched50 && ema50Sloped)) && keyIntact) {
        breakdown.emaReaction = 15; // Pullback chuẩn về vùng EMA20/50!
      } else if (stretchATR <= 1.2 && keyIntact) {
        breakdown.emaReaction = 10; // Giá vẫn đang bám sát dải EMA20
      } else if (stretchATR <= assetCfg.maxStretchAtr) {
        breakdown.emaReaction = 5;
      }

      // 6. Nến xác nhận đã đóng (10 pts)
      const body = Math.abs(bar.close - bar.open);
      const lowerWick = Math.min(bar.open, bar.close) - bar.low;
      const upperWick = bar.high - Math.max(bar.open, bar.close);
      const isBullCandle = bar.close > bar.open;
      const isBearCandle = bar.close < bar.open;
      const bullishRejection = lowerWick > Math.max(body * 1.2, atr * 0.25) && (bar.close > ema20 || (recentTouchEma50Buy && bar.close > ema50));
      const bearishRejection = upperWick > Math.max(body * 1.2, atr * 0.25) && (bar.close < ema20 || (recentTouchEma50Sell && bar.close < ema50));
      const strongEma50RejBuy = recentTouchEma50Buy && ema50Sloped && isBullCandle && body >= atr * 0.45 && bar.close > ema50;
      const strongEma50RejSell = recentTouchEma50Sell && ema50Sloped && isBearCandle && body >= atr * 0.45 && bar.close < ema50;

      const barSpan = Math.max(1e-9, bar.high - bar.low);
      const closeInUpperHalf = (bar.close - bar.low) / barSpan >= 0.50;
      const closeInLowerHalf = (bar.high - bar.close) / barSpan >= 0.50;

      if (isBuy) {
        if (isBullCandle && bar.close > ema20 && (bar.close > prevBar.high || body >= atr * 0.35 || bullishRejection)) {
          breakdown.candleConfirm = 10;
        } else if ((isBullCandle && bar.close > ema20) || bullishRejection || strongEma50RejBuy || ((touched20 || touched50) && bar.close > ema20 && (closeInUpperHalf || livePrice > bar.high))) {
          breakdown.candleConfirm = 8;
        } else if (bar.close > ema20) {
          breakdown.candleConfirm = 4;
        }
      } else {
        if (isBearCandle && bar.close < ema20 && (bar.close < prevBar.low || body >= atr * 0.35 || bearishRejection)) {
          breakdown.candleConfirm = 10;
        } else if ((isBearCandle && bar.close < ema20) || bearishRejection || strongEma50RejSell || ((touched20 || touched50) && bar.close < ema20 && (closeInLowerHalf || livePrice < bar.low))) {
          breakdown.candleConfirm = 8;
        } else if (bar.close < ema20) {
          breakdown.candleConfirm = 4;
        }
      }

      // 7. MTF đồng thuận (10 pts)
      const mtf = evaluateMTFAlignment(dir, options.mtfContext, livePrice);
      breakdown.mtfAlignment = mtf.score;

      const total = breakdown.emaOrder + breakdown.emaSlope + breakdown.emaDistanceD +
                    breakdown.structure + breakdown.emaReaction + breakdown.candleConfirm + breakdown.mtfAlignment;

      return {
        direction: dir,
        total,
        breakdown,
        crossGuardPassed,
        mtf,
        touched20,
        touched50,
        emaAligned,
        ema20Sloped,
        ema50Sloped
      };
    }

    const buyEval = scoreDirection('BUY');
    const sellEval = scoreDirection('SELL');
    const best = buyEval.total >= sellEval.total ? buyEval : sellEval;
    let finalScore = best.total;

    // Nếu thị trường CHOP -> ép về WAIT (<40)
    if (isChop) {
      finalScore = Math.min(finalScore, 32);
    } else if (isSideway && !isBreakoutUp && !isBreakoutDown) {
      finalScore = Math.min(finalScore, 55); // Chỉ WATCH biên trong Sideway
    } else if (overextended) {
      finalScore = Math.min(finalScore, 64); // Giá dãn quá xa EMA20 -> Chặn đu đỉnh/đáy, giữ ở SETUP chờ hồi
    }

    let signalQualityState = 'WAIT';
    if (finalScore >= 90) signalQualityState = 'STRONG SETUP';
    else if (finalScore >= 75) signalQualityState = 'CONFIRMED';
    else if (finalScore >= 60) signalQualityState = 'SETUP';
    else if (finalScore >= 40) signalQualityState = 'WATCH';

    // Phân loại 5 trạng thái thị trường chuẩn Section 2 & Section 5
    let marketState = 'SIDEWAY';
    let marketStateLabel = 'SIDEWAY (Đi ngang)';
    let pullbackType = 'NONE';

    if (isChop) {
      marketState = 'CHOP';
      marketStateLabel = 'CHOP (Nhiễu — WAIT)';
    } else if (isSideway && !isBreakoutUp && !isBreakoutDown) {
      marketState = 'SIDEWAY';
      marketStateLabel = 'SIDEWAY (Đi ngang — Không cần vào lệnh)';
    } else if (ema20 > ema50) {
      if (recentTouchEma50Buy && ema50Slope1 > 0 && (!structure.lastSwingLow || bar.close >= structure.lastSwingLow)) {
        marketState = 'PULLBACK';
        pullbackType = 'DEEP_EMA50_HEALTHY';
        marketStateLabel = 'PULLBACK (Hồi sâu EMA50 — Khỏe)';
      } else if (recentTouchEma20Buy && bar.low <= ema20 + atr * 0.25) {
        marketState = 'PULLBACK';
        pullbackType = 'SHALLOW_EMA20';
        marketStateLabel = 'PULLBACK (Hồi nông EMA20)';
      } else if (ema20Slope1 <= 0 && !dExpanding && bar.close < ema20) {
        marketState = 'PULLBACK';
        pullbackType = 'WEAKENING';
        marketStateLabel = 'SUY YẾU (Cảnh giác hồi sâu)';
      } else {
        marketState = 'UPTREND';
        marketStateLabel = 'UPTREND (Xu hướng tăng)';
      }
    } else {
      if (recentTouchEma50Sell && ema50Slope1 < 0 && (!structure.lastSwingHigh || bar.close <= structure.lastSwingHigh)) {
        marketState = 'PULLBACK';
        pullbackType = 'DEEP_EMA50_HEALTHY';
        marketStateLabel = 'PULLBACK (Hồi sâu EMA50 — Khỏe)';
      } else if (recentTouchEma20Sell && bar.high >= ema20 - atr * 0.25) {
        marketState = 'PULLBACK';
        pullbackType = 'SHALLOW_EMA20';
        marketStateLabel = 'PULLBACK (Hồi nông EMA20)';
      } else if (ema20Slope1 >= 0 && !dExpanding && bar.close > ema20) {
        marketState = 'PULLBACK';
        pullbackType = 'WEAKENING';
        marketStateLabel = 'SUY YẾU (Cảnh giác hồi sâu)';
      } else {
        marketState = 'DOWNTREND';
        marketStateLabel = 'DOWNTREND (Xu hướng giảm)';
      }
    }
    if (overextended && marketState !== 'CHOP' && marketState !== 'SIDEWAY') {
      marketState = ema20 >= ema50 ? 'UPTREND' : 'DOWNTREND';
      pullbackType = 'OVEREXTENDED';
      marketStateLabel = `${marketState} (Dãn xa EMA20 — Chờ hồi)`;
    }

    // Hạn chế tuyệt đối đánh Sideway: không tự động vào lệnh khi giá đi ngang trong hộp SW (chờ phá vỡ rõ động lượng sóng)
    const dec = assetCfg.decimals;
    const rangeReversal = null;

    const newsGuard = options.newsGuard && options.newsGuard.active ? options.newsGuard : null;
    const activeDirection = best.direction;
    const dirIsBuy = activeDirection === 'BUY';

    // Kiểm tra điều kiện phát tín hiệu vào lệnh (Chỉ bắn khi CONFIRMED >= 75 và vượt qua mọi chốt an toàn)
    const invalidationBroken = dirIsBuy
      ? (structure.choch === 'CHOCH_BEAR' || (structure.lastSwingLow && livePrice < structure.lastSwingLow))
      : (structure.choch === 'CHOCH_BULL' || (structure.lastSwingHigh && livePrice > structure.lastSwingHigh));

    // Đảm bảo giá live cũng không quay đầu xuyên ngược cản EMA20 (hoặc EMA50 khi hồi sâu khỏe)
    const activeGuardEma = (pullbackType === 'DEEP_EMA50_HEALTHY') ? ema50 : ema20;
    const liveConfirmsDir = rangeReversal
      ? true
      : (dirIsBuy ? (livePrice >= activeGuardEma - atr * 0.05) : (livePrice <= activeGuardEma + atr * 0.05));

    const isAsianSession = assetCfg.session === 'ASIAN';
    const effectiveMinD = +(assetCfg.minD + (isAsianSession ? 0.08 : 0)).toFixed(2);
    const effectiveMaxD = assetCfg.waveType === 'SCALP' ? 2.0 : 2.4;
    const dTooStretched = !rangeReversal && (dRatio > effectiveMaxD);
    const dRatioOK = rangeReversal ? true : (dRatio >= effectiveMinD && !dTooStretched);

    // Bắt buộc cấu trúc sóng đúng chiều xu hướng (HH/HL hoặc BOS_BULL cho BUY; LH/LL hoặc BOS_BEAR cho SELL)
    // Loại bỏ việc cho phép vào lệnh khi cấu trúc MIXED dễ dính đỉnh/đáy đảo chiều
    const structureValid = dirIsBuy
      ? (structure.label === 'HH/HL' || structure.bos === 'BOS_BULL')
      : (structure.label === 'LH/LL' || structure.bos === 'BOS_BEAR');

    // Chặn bắt dao rơi / cản sóng hồi: Khung M5 không được phép đi ngược xu hướng (ví dụ SELL nhưng nến M5 đang bật tăng BULL)
    const mtfM5Opposing = dirIsBuy
      ? (best.mtf && best.mtf.tfs && best.mtf.tfs.m5 && best.mtf.tfs.m5.dir === 'BEAR')
      : (best.mtf && best.mtf.tfs && best.mtf.tfs.m5 && best.mtf.tfs.m5.dir === 'BULL');

    const rsiFilterOK = dirIsBuy ? !isRsiOverbought : !isRsiOversold;

    // Hợp lưu Supertrend (ATR 10, 3.0) cùng EMA20/50:
    // Nếu nến đóng VÀ giá live vẫn bị Supertrend đè ngược chiều -> Chặn bẫy đảo chiều sớm (Bull/Bear Trap)
    const stTargetDir = dirIsBuy ? 1 : -1;
    const stDirMatch = stClosed ? (stClosed.dir === stTargetDir) : true;
    const stLiveBreak = stClosed ? (dirIsBuy ? (livePrice > stClosed.value) : (livePrice < stClosed.value)) : true;
    const stLiveFlip = stLive ? (stLive.dir === stTargetDir) : false;
    const supertrendOK = rangeReversal ? true : (stDirMatch || stLiveFlip || stLiveBreak);

    if (!rangeReversal && stDirMatch && !isChop && (!isSideway || isBreakoutUp || isBreakoutDown)) {
      const stBonus = stRecentlyFlipped ? 4 : 2;
      finalScore = Math.min(100, finalScore + stBonus);
      if (finalScore >= 90) signalQualityState = 'STRONG SETUP';
      else if (finalScore >= 75) signalQualityState = 'CONFIRMED';
    }

    // Chặn tuyệt đối nếu H1 ngược hẳn (h1Opposing). Với H1 chuyển pha (h1WeakOpposing = giá đã phá qua H1 EMA50, chỉ chờ EMA20 cắt theo),
    // chỉ khóa trong phiên Á hoặc khi điểm chưa đạt chuẩn cao (>= 85) để không bỏ lỡ đầu sóng Âu/Mỹ khi M30+M15+M5 đã đồng pha.
    const h1EmaNotAligned = Boolean(
      best.mtf && (
        best.mtf.h1Opposing ||
        (best.mtf.h1WeakOpposing && (isAsianSession || finalScore < 85))
      )
    );

    const minEmitScore = isAsianSession
      ? (assetCfg.waveType === 'SCALP' ? 90 : 88)
      : (assetCfg.waveType === 'SCALP' ? 84 : 82);

    // Tính trước khoảng SL cấu trúc gọn quanh vùng hồi EMA50 / đáy-đỉnh cục bộ 6 nến gần nhất
    let slPrice, tp1Price, tp2Price, tp3Price, invalidationPrice;
    const atrSlFloor = atr * (assetCfg.waveType === 'SCALP' ? 0.85 : 0.95);
    const effectiveMinSl = Math.min(assetCfg.maxSl, Math.max(assetCfg.minSl, atrSlFloor));
    const sign = dirIsBuy ? 1 : -1;
    let rawSlDist = assetCfg.defaultSl;
    let ema50AnchorDist = 0;

    let recentPullbackEdge = null;
    for (let k = Math.max(0, evalIdx - 5); k <= evalIdx; k++) {
      const val = dirIsBuy ? Number(bars[k].low) : Number(bars[k].high);
      if (recentPullbackEdge === null || (dirIsBuy ? val < recentPullbackEdge : val > recentPullbackEdge)) {
        recentPullbackEdge = val;
      }
    }

    if (rangeReversal) {
      const boxSlDist = Math.min(assetCfg.maxSl, Math.max(effectiveMinSl, Math.abs(livePrice - rangeReversal.edge) + atr * 0.30));
      slPrice = +(livePrice - sign * boxSlDist).toFixed(dec);
      invalidationPrice = +(rangeReversal.edge).toFixed(dec);
      const boxTp1 = Math.min(assetCfg.maxTp1 || assetCfg.minTp1 * 1.25, Math.max(assetCfg.minTp1 * 0.95, boxSlDist * 1.25, Math.abs(rangeReversal.target - livePrice)));
      tp1Price = +(livePrice + sign * boxTp1).toFixed(dec);
      tp2Price = +(livePrice + sign * Math.max(assetCfg.minTp2, boxTp1 * 1.9)).toFixed(dec);
      tp3Price = +(livePrice + sign * Math.max(assetCfg.minTp3, boxTp1 * 2.8)).toFixed(dec);
    } else {
      const ema20Edge = ema20;
      const ema50Edge = ema50;
      const useDeepEma50Sl = pullbackType === 'DEEP_EMA50_HEALTHY' || (Math.abs(ema50Edge - livePrice) <= assetCfg.maxSl * 1.15);
      const dynamicEmaGuard = useDeepEma50Sl ? ema50Edge : ema20Edge;
      const localEdge = recentPullbackEdge !== null ? recentPullbackEdge : dynamicEmaGuard;
      const structAnchor = dirIsBuy
        ? (structure.lastSwingLow || localEdge)
        : (structure.lastSwingHigh || localEdge);
      const tightStruct = dirIsBuy ? Math.max(structAnchor, localEdge) : Math.min(structAnchor, localEdge);
      const structDistOnly = dirIsBuy ? (livePrice - tightStruct) : (tightStruct - livePrice);
      const slRef = (structDistOnly >= effectiveMinSl * 0.70)
        ? tightStruct
        : (dirIsBuy ? Math.min(tightStruct, dynamicEmaGuard) : Math.max(tightStruct, dynamicEmaGuard));
      rawSlDist = (dirIsBuy ? (livePrice - slRef) : (slRef - livePrice)) + atr * 0.20;
      ema50AnchorDist = Math.abs(livePrice - ema20);
      const clampedSlDist = Math.min(assetCfg.maxSl, Math.max(effectiveMinSl, rawSlDist));
      slPrice = +(livePrice - sign * clampedSlDist).toFixed(dec);
      invalidationPrice = +(structAnchor).toFixed(dec);

      // Cân đối R:R (>= 1:1.25) & tối ưu tỷ lệ Win TP1 (~7.5-9.5 giá Vàng): TP1 ~1.25x SL, TP2 ~2.0x TP1, TP3 ~3.0x TP1
      const tp1Dist = Math.min(assetCfg.maxTp1 || assetCfg.minTp1 * 1.25, Math.max(assetCfg.minTp1, clampedSlDist * 1.25));
      const tp2Dist = Math.max(assetCfg.minTp2, tp1Dist * 1.95);
      const tp3Dist = Math.max(assetCfg.minTp3, tp1Dist * 2.95);
      tp1Price = +(livePrice + sign * tp1Dist).toFixed(dec);
      tp2Price = +(livePrice + sign * tp2Dist).toFixed(dec);
      tp3Price = +(livePrice + sign * tp3Dist).toFixed(dec);
    }

    // Chặn tuyệt đối nếu khoảng SL cấu trúc thực tế vượt xa trần SL an toàn (> max(1.35x maxSl, 1.25x ATR) -> cắt cụt SL sẽ bị râu quét!)
    // hoặc giá bỏ quá xa ngay cả EMA20 (> 1.45x maxSl) và vượt maxStretchAtr
    const slStructCeil = Math.max(assetCfg.maxSl * 1.35, atr * 1.25);
    const slStructTooWide = !rangeReversal && (rawSlDist > slStructCeil);
    const slTooWide = slStructTooWide || ((ema50AnchorDist > assetCfg.maxSl * 1.45) && (stretchATR > 1.15));

    // Chống đu đỉnh/đáy tại điểm vào: nếu không phải nến phá hộp Sideway, giá phải bám gần EMA20 (<= 1.05x ATR Á / 1.15x Âu-Mỹ)
    const entryStretchCap = isAsianSession ? 1.05 : 1.15;
    const entryTooFarFromEma = !rangeReversal && !isBreakoutUp && !isBreakoutDown && (stretchATR > entryStretchCap);

    // Nến đóng cửa xác nhận lực đẩy/từ chối đúng chiều BUY/SELL (hoặc giá live đã phá hẳn cực trị nến hồi sát EMA)
    const barRange = Math.max(1e-9, Number(bar.high) - Number(bar.low));
    const pullbackBreak = (best.touched20 || best.touched50) && (dirIsBuy ? livePrice > bar.high : livePrice < bar.low);
    const candleDirConfirm = dirIsBuy
      ? (bar.close > bar.open || (bar.close - bar.low) / barRange >= 0.50 || pullbackBreak)
      : (bar.close < bar.open || (bar.high - bar.close) / barRange >= 0.50 || pullbackBreak);

    const trendEmitOK =
      !isChop &&
      (!isSideway || isBreakoutUp || isBreakoutDown) &&
      finalScore >= minEmitScore &&
      !overextended &&
      !entryTooFarFromEma &&
      !slTooWide &&
      rsiFilterOK &&
      supertrendOK &&
      dRatioOK &&
      best.crossGuardPassed &&
      best.breakdown.candleConfirm >= 8 &&
      candleDirConfirm &&
      best.breakdown.emaOrder >= 20 &&
      !best.mtf.conflict &&
      !h1EmaNotAligned &&
      !invalidationBroken &&
      liveConfirmsDir &&
      structureValid &&
      !mtfM5Opposing;

    const shouldEmit = !newsGuard && trendEmitOK;

    if (newsGuard) {
      signalQualityState = 'WAIT';
    }

    const blockReasons = [];
    if (newsGuard) blockReasons.push(`🛡️ Khóa an toàn quanh Tin Đỏ (±15p): ${newsGuard.eventTitle} lúc ${newsGuard.timeStr}`);
    if (isChop) blockReasons.push(`⏸️ Thị trường nhiễu CHOP (${chopSigns}/5 dấu hiệu, D=${dRatio}) — Không cần vào lệnh`);
    if (isSideway && !isBreakoutUp && !isBreakoutDown) blockReasons.push(`⏸️ Đang Sideway hộp [${swBottom.toFixed(dec)}-${swTop.toFixed(dec)}] — Không cần vào lệnh, chờ phá vỡ rõ động lượng sóng`);
    if (!rsiFilterOK) blockReasons.push(`RSI ${dirIsBuy ? 'Quá mua' : 'Quá bán'} (${rsi}) -> Chặn ${dirIsBuy ? 'mua đuổi đỉnh' : 'bán đuổi đáy cản'}`);
    if (!supertrendOK && stClosed) blockReasons.push(`Supertrend(10,3) đang ${stClosed.dir === 1 ? 'Xanh TĂNG' : 'Đỏ GIẢM'} ($${stClosed.value.toFixed(dec)}) — chưa đồng thuận ${activeDirection} cùng EMA`);
    if (slStructTooWide) blockReasons.push(`SL cấu trúc (${rawSlDist.toFixed(dec)}) vượt xa trần an toàn (${assetCfg.maxSl}) — đứng ngoài tránh bị râu quét SL giữa vùng nhiễu`);
    else if (slTooWide) blockReasons.push(`Giá cách EMA20 quá xa (${ema50AnchorDist.toFixed(dec)} > trần SL ${assetCfg.maxSl}) -> Chờ giá hồi sát EMA hơn`);
    if (dTooStretched) blockReasons.push(`EMA20 dãn quá căng (D=${dRatio} > ${effectiveMaxD}) — Chặn mua/bán cuối sóng`);
    else if (!dRatioOK) blockReasons.push(`Khoảng cách EMA hẹp (D=${dRatio} < ${effectiveMinD} chuẩn ${assetCfg.key.toUpperCase()})`);
    if (overextended) blockReasons.push(`Giá cách EMA20 quá xa (${stretchATR}x ATR > ${assetCfg.maxStretchAtr}x) -> Chặn đu đỉnh/đáy`);
    else if (entryTooFarFromEma) blockReasons.push(`Chờ giá hồi về sát vùng đệm EMA20 hơn (${stretchATR}x ATR > ${entryStretchCap}x) để giữ SL gọn an toàn`);
    if (!best.crossGuardPassed && !rangeReversal) blockReasons.push('Giao cắt EMA20/50 chưa qua kiểm chứng 5 bước');
    if ((best.breakdown.candleConfirm < 8 || !candleDirConfirm) && !rangeReversal) blockReasons.push('Chờ nến đóng xác nhận lực đẩy/rút chân đúng chiều rõ ràng');
    if (!structureValid && !rangeReversal) blockReasons.push(`Cấu trúc sóng (${structure.label}) chưa rõ ${dirIsBuy ? 'HH/HL' : 'LH/LL'}`);
    if (invalidationBroken && !rangeReversal) blockReasons.push(`Đã phá cấu trúc vô hiệu hóa tại $${invalidationPrice}`);
    if (!liveConfirmsDir) blockReasons.push(`Giá live ($${livePrice.toFixed(dec)}) chưa giữ vững đúng phía EMA bảo vệ ($${activeGuardEma.toFixed(dec)})`);
    if (best.mtf.conflict && !rangeReversal) blockReasons.push(`Xung đột đa khung (${best.mtf.summary})`);
    else if (h1EmaNotAligned && !rangeReversal) blockReasons.push(`Khung H1 chưa đồng thuận EMA20/50 (${best.mtf.summary}) — tránh vào ngược sóng H1`);
    if (mtfM5Opposing && !rangeReversal) blockReasons.push(`Khung M5 đang đi ngược hướng (${best.mtf.summary})`);
    if (!rangeReversal && finalScore < minEmitScore) blockReasons.push(`Điểm chất lượng ${finalScore}/100 (< ${minEmitScore} SNIPER)`);

    const stSummaryTag = stClosed ? ` • ST(10,3) ${dirIsBuy ? '↑' : '↓'} $${stClosed.value.toFixed(dec)}` : '';
    const reasonText = shouldEmit
      ? (rangeReversal
          ? `[SIDEWAY RANGE ${finalScore}/100] • Đảo chiều biên ${dirIsBuy ? 'dưới' : 'trên'} [${swBottom.toFixed(dec)}-${swTop.toFixed(dec)}] • Nến từ chối biên rõ • SL ngoài biên $${slPrice}`
          : `[${signalQualityState} ${finalScore}/100] • Trạng thái: ${marketStateLabel} • Cấu trúc: ${structure.label} • D=${dRatio} • ${best.mtf.summary}${stSummaryTag} • SL đặt theo cấu trúc sau mốc vô hiệu hóa $${invalidationPrice}`)
      : `[${signalQualityState} ${finalScore}/100] • ${marketStateLabel} • ${blockReasons[0] || 'Đang chờ hội tụ đủ điều kiện'}`;

    return {
      ready: true,
      asset: assetCfg.key,
      livePrice: +livePrice.toFixed(dec),
      closedBarTime: bar.time,
      marketState,
      marketStateLabel,
      pullbackType,
      signalQualityState,
      score: finalScore,
      direction: activeDirection,
      shouldEmit,
      newsGuard,
      rangeReversal: !!rangeReversal,
      overextended,
      stretchATR,
      dRatio,
      dExpanding,
      ema20: +ema20.toFixed(dec),
      ema50: +ema50.toFixed(dec),
      atr: +atr.toFixed(dec),
      ema20Slope: +ema20Slope1.toFixed(4),
      ema50Slope: +ema50Slope1.toFixed(4),
      supertrend: stClosed ? {
        value: +stClosed.value.toFixed(dec),
        dir: stClosed.dir === 1 ? 'BULL' : 'BEAR',
        flipped: !!stClosed.flipped,
        recentFlip: stRecentlyFlipped
      } : null,
      structure: structure.label,
      bos: structure.bos,
      choch: structure.choch,
      lastSwingHigh: structure.lastSwingHigh,
      lastSwingLow: structure.lastSwingLow,
      swTop: isFinite(swTop) ? +swTop.toFixed(dec) : null,
      swBottom: isFinite(swBottom) ? +swBottom.toFixed(dec) : null,
      chopSigns,
      breakdown: best.breakdown,
      mtf: best.mtf,
      sl: slPrice,
      tp1: tp1Price,
      tp2: tp2Price,
      tp3: tp3Price,
      waveType: assetCfg.waveType,
      invalidationPrice,
      blockReasons,
      reason: reasonText
    };
  }

  return {
    calculateEMAArray,
    calculateATRArray,
    calculateSupertrend,
    extractSwings,
    detectStructure,
    evaluateMTFAlignment,
    analyze,
    getAssetConfig
  };
}));
