/* BarthON 首頁開場:釘住的深色舞台 + 程式即時繪製的正裝錶。
 * - 沒有捲動時,指針顯示訪客裝置的真實時間。
 * - 捲動時指針跟著轉、鏡頭依五個段落推近/拉遠;停下後指針轉回正確時間。
 * - 第五段若有主理人照片(#owner img,由 index.html 的 _applyCopy 帶入),手錶淡出、照片淡入。
 * 手錶本體有兩種畫法:
 *   - 擬真 3D(intro-watch-3d.js + three.js):就緒後由它畫在下層的 #watch3d,這裡只在上層疊暗角。
 *   - 平面 Canvas 2D(本檔的 drawWatch):3D 載入失敗或裝置不支援 WebGL 時的備援。 */
(function(){
  var cv = document.getElementById('watch');
  var intro = document.getElementById('intro'), stage = document.getElementById('stage');
  if (!cv || !intro || !stage || !cv.getContext) return;
  var ctx = cv.getContext('2d');
  var cta = document.getElementById('introCta'), hint = document.getElementById('introHint');
  var owner = document.getElementById('owner'), ownerImg = owner ? owner.querySelector('img') : null;
  var chapters = [].slice.call(intro.querySelectorAll('.chapter'));
  var railItems = [].slice.call(intro.querySelectorAll('.rail li'));
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var SPIN = 300;                  // 整段開場捲完,指針共轉過幾分鐘(300 = 5 小時)
  var HOLD = 0.35;                 // 最後一段停留的長度(以「段」為單位)
  // 停止捲動後指針轉回真實時間的節奏:先停 BACK_WAIT 秒不動,再用 BACK_RAMP 秒慢慢起步,之後以 BACK_RATE 的速度收斂(數字越小越慢)
  var BACK_WAIT = 1.0, BACK_RAMP = 1.2, BACK_RATE = 1.3;
  var SEGS = chapters.length - 1;  // 鏡頭移動的段數
  var SPAN = SEGS + HOLD;

  // 鏡頭關鍵格:z 放大倍率、(fx,fy) 對準錶面的哪一點(錶殼半徑 = 1)、(ax,ay) 該點落在畫面的哪裡
  var KD = [
    {z:1.00, fx:0,   fy:0,    ax:.63, ay:.50},   // 01 全錶
    {z:2.50, fx:0,   fy:-.34, ax:.65, ay:.57},   // 02 12 點字標
    {z:3.70, fx:.59, fy:0,    ax:.65, ay:.56},   // 03 3 點日期窗
    {z:3.20, fx:0,   fy:.40,  ax:.65, ay:.58},   // 04 6 點小秒針
    {z:1.10, fx:0,   fy:0,    ax:.63, ay:.50}    // 05 拉回(有主理人照片時手錶淡出)
  ];
  var KM = [
    {z:1.00, fx:0,   fy:0,    ax:.50, ay:.56},
    {z:2.30, fx:0,   fy:-.34, ax:.50, ay:.60},
    {z:3.00, fx:.59, fy:0,    ax:.50, ay:.60},
    {z:2.80, fx:0,   fy:.40,  ax:.50, ay:.62},
    {z:1.06, fx:0,   fy:0,    ax:.50, ay:.55}
  ];

  var W = 0, H = 0, DPR = 1, S0 = 100, unit = 100;
  var p = 0, target = 0, offset = 0, lastScroll = -1e9, last = 0, lastDraw = -1e9, active = 0, running = true, ownerShown = -1, stopAt = -1;
  var hasConic = typeof ctx.createConicGradient === 'function';
  // 擬真 3D:有掛 intro-watch-3d.js 才等它;r3 就緒前先留黑,等太久(WAIT3D 毫秒)就先畫平面版
  var want3d = !!document.querySelector('script[data-intro3d]'), r3 = null, mix = 0, t0 = performance.now(), WAIT3D = 3500;
  var TAU = Math.PI * 2;
  var SERIF = '"Cormorant Garamond", Georgia, serif', SANS = '"Noto Sans TC", sans-serif';
  var IVORY = '#f4f1ea', GOLD = ['#f8ebc6','#d5b56f','#8f6f34','#e2c583','#86662d'];

  function clamp(v,a,b){ return v < a ? a : v > b ? b : v; }
  function lerp(a,b,t){ return a + (b - a) * t; }
  function ease(t){ return t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2; }

  function resize(){
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = stage.clientWidth; H = stage.clientHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    S0 = W < 760 ? Math.min(H * .24, W * .36) : Math.min(H * .28, W * .2);
    if (r3) r3.resize(W, H, DPR);
    lastDraw = -1e9;
  }
  function readScroll(){
    var total = intro.offsetHeight - H;
    target = total > 0 ? clamp(-intro.getBoundingClientRect().top / total, 0, 1) : 0;
  }
  function camera(pp){
    var K = W < 760 ? KM : KD;
    var seg = Math.min(pp * SPAN, SEGS);
    var i = Math.min(Math.floor(seg), SEGS - 1), f = seg - i;
    var e = ease(clamp((f - .28) / .72, 0, 1));
    var a = K[i], b = K[i + 1];
    return {
      z: Math.exp(lerp(Math.log(a.z), Math.log(b.z), e)),
      fx: lerp(a.fx, b.fx, e), fy: lerp(a.fy, b.fy, e),
      ax: lerp(a.ax, b.ax, e), ay: lerp(a.ay, b.ay, e),
      seg: seg, i: i, e: e, last: i === SEGS - 1 ? e : 0
    };
  }
  function setActive(i){
    if (i === active) return;
    active = i;
    chapters.forEach(function(c, k){ c.classList.toggle('is-active', k === i); });
    railItems.forEach(function(c, k){ c.classList.toggle('is-active', k === i); });
    if (cta) cta.classList.toggle('is-active', i === 0 || i === SEGS);
    if (hint) hint.classList.toggle('is-off', i !== 0);
  }

  /* ---------- 繪圖工具(單位:錶殼半徑 = 1) ---------- */
  function lin(P,x0,y0,x1,y1){
    var g = ctx.createLinearGradient(x0,y0,x1,y1);
    g.addColorStop(0,P[0]); g.addColorStop(.25,P[1]); g.addColorStop(.52,P[2]); g.addColorStop(.78,P[3]); g.addColorStop(1,P[4]);
    return g;
  }
  function con(P, angle){
    if (!hasConic) return lin(P,-1,-1,1,1);
    var g = ctx.createConicGradient(angle, 0, 0);
    [[0,P[0]],[.08,P[1]],[.2,P[2]],[.33,P[3]],[.5,P[0]],[.58,P[1]],[.7,P[4]],[.85,P[3]],[1,P[0]]].forEach(function(s){ g.addColorStop(s[0], s[1]); });
    return g;
  }
  function radial(x,y,r0,r1,stops){
    var g = ctx.createRadialGradient(x,y,r0,0,0,r1);
    stops.forEach(function(s){ g.addColorStop(s[0], s[1]); });
    return g;
  }
  function circle(r){ ctx.beginPath(); ctx.arc(0,0,r,0,TAU); }
  function rr(x,y,w,h,r){
    ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
  }
  // 文字:以 100px 字級繪製再縮小;用字形的實際墨跡範圍置中,(x,y) 即文字的視覺中心
  function label(str, x, y, size, font, color, spacing){
    ctx.save(); ctx.translate(x,y); ctx.scale(size/100, size/100);
    ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    var m = ctx.measureText(str);
    var asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
    var dy = (isFinite(asc) && isFinite(desc)) ? (asc - desc) / 2 : 34;
    if (!spacing){
      var l = m.actualBoundingBoxLeft, r = m.actualBoundingBoxRight;
      ctx.fillText(str, (isFinite(l) && isFinite(r)) ? (l - r) / 2 : -m.width / 2, dy);
    } else {
      var sp = spacing * 100, ws = [], total = 0, i;
      for (i = 0; i < str.length; i++){ ws[i] = ctx.measureText(str[i]).width; total += ws[i] + (i ? sp : 0); }
      var cx = -total / 2;
      for (i = 0; i < str.length; i++){ ctx.fillText(str[i], cx, dy); cx += ws[i] + sp; }
    }
    ctx.restore();
  }
  function ticks(n, r0, r1, lw, color, pick){
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'butt';
    for (var k = 0; k < n; k++){
      if (pick && !pick(k)) continue;
      ctx.save(); ctx.rotate(k * TAU / n);
      ctx.beginPath(); ctx.moveTo(0, -r0); ctx.lineTo(0, -r1); ctx.stroke(); ctx.restore();
    }
  }
  function shadowOn(blur, ox, oy, a){
    ctx.shadowColor = 'rgba(0,0,0,' + (a || .6) + ')'; ctx.shadowBlur = blur * unit; ctx.shadowOffsetX = ox * unit; ctx.shadowOffsetY = oy * unit;
  }

  /* ---------- 正裝錶:金殼、藍色太陽紋面、小秒針、日期窗、深棕皮帶 ---------- */
  function strap(){
    [-1, 1].forEach(function(s){
      ctx.beginPath();
      ctx.moveTo(-.5, s*.86); ctx.lineTo(.5, s*.86); ctx.lineTo(.43, s*3.4); ctx.lineTo(.43, s*9);
      ctx.lineTo(-.43, s*9); ctx.lineTo(-.43, s*3.4); ctx.closePath();
      var g = ctx.createLinearGradient(-.5,0,.5,0);
      g.addColorStop(0,'#0c0907'); g.addColorStop(.18,'#241810'); g.addColorStop(.5,'#2e2016'); g.addColorStop(.82,'#241810'); g.addColorStop(1,'#0c0907');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(200,166,103,.38)'; ctx.lineWidth = .011; ctx.setLineDash([.05,.04]);
      [-1, 1].forEach(function(e){
        ctx.beginPath(); ctx.moveTo(e*.44, s*1.3); ctx.lineTo(e*.375, s*3.4); ctx.lineTo(e*.375, s*9); ctx.stroke();
      });
      ctx.setLineDash([]);
    });
  }
  function lugs(){
    [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(function(s){
      ctx.save(); ctx.scale(s[0], s[1]);
      ctx.beginPath();
      ctx.moveTo(.5,.6); ctx.lineTo(.5,1.12); ctx.quadraticCurveTo(.5,1.17,.55,1.17);
      ctx.lineTo(.6,1.17); ctx.quadraticCurveTo(.648,1.17,.655,1.12); ctx.lineTo(.72,.6); ctx.closePath();
      ctx.fillStyle = lin(GOLD,.5,0,.72,0); ctx.fill();
      ctx.restore();
    });
  }
  function crown(){
    rr(.98, -.105, .15, .21, .03);
    ctx.fillStyle = lin(GOLD, 0, -.105, 0, .105); ctx.fill();
    ctx.strokeStyle = 'rgba(30,22,10,.45)'; ctx.lineWidth = .008;
    for (var y = -.075; y <= .0751; y += .03){ ctx.beginPath(); ctx.moveTo(1.02, y); ctx.lineTo(1.11, y); ctx.stroke(); }
  }
  function dauphine(angle, len, w, tail){
    ctx.save(); ctx.rotate(angle);
    ctx.save(); shadowOn(.03, .014, .02);
    ctx.beginPath(); ctx.moveTo(-w,0); ctx.lineTo(0,-len); ctx.lineTo(w,0); ctx.lineTo(0,tail); ctx.closePath(); ctx.fillStyle = '#a17d3a'; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.moveTo(-w,0); ctx.lineTo(0,-len); ctx.lineTo(0,tail); ctx.closePath(); ctx.fillStyle = '#f3dfab'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(w,0); ctx.lineTo(0,-len); ctx.lineTo(0,tail); ctx.closePath(); ctx.fillStyle = '#a17d3a'; ctx.fill();
    ctx.restore();
  }
  function drawWatch(mins, secs, pp, date){
    var k;
    strap(); lugs(); crown();
    // 錶殼與錶圈
    ctx.save(); shadowOn(.12, 0, .05); circle(1); ctx.fillStyle = GOLD[2]; ctx.fill(); ctx.restore();
    circle(1); ctx.fillStyle = con(GOLD, -1.1); ctx.fill();
    circle(.93); ctx.fillStyle = con(['#fff3d2','#caa861','#7c5d27','#e8cf92','#7a5b26'], .6); ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,10,.6)'; ctx.lineWidth = .008; ctx.stroke();
    circle(.835); ctx.fillStyle = lin(GOLD,.7,.7,-.7,-.7); ctx.fill();
    ctx.strokeStyle = 'rgba(40,26,6,.7)'; ctx.lineWidth = .01; ctx.stroke();
    // 面盤
    circle(.8); ctx.fillStyle = radial(-.15,-.2,.05,.8,[[0,'#22303f'],[.55,'#121b27'],[1,'#070c13']]); ctx.fill();
    if (hasConic){
      var sb = ctx.createConicGradient(-.5, 0, 0), n = 18;
      for (k = 0; k <= n; k++) sb.addColorStop(k/n, k % 2 ? 'rgba(255,255,255,0)' : 'rgba(190,210,235,.075)');
      circle(.8); ctx.fillStyle = sb; ctx.fill();
    }
    ticks(60, .775, .75, .005, 'rgba(244,241,234,.5)', function(k){ return k % 5 !== 0; });
    ticks(12, .775, .735, .011, 'rgba(244,241,234,.9)');
    var ig = ctx.createLinearGradient(-.024,0,.024,0);
    ig.addColorStop(0,'#fbeecb'); ig.addColorStop(.5,'#d2b06a'); ig.addColorStop(1,'#8c6c31');
    for (k = 0; k < 12; k++){
      if (k === 3) continue;
      ctx.save(); ctx.rotate(k * Math.PI / 6); ctx.fillStyle = ig;
      if (k === 0){ ctx.fillRect(-.052, -.7, .04, .17); ctx.fillRect(.012, -.7, .04, .17); }
      else if (k === 6){ ctx.fillRect(-.022, -.7, .044, .05); }
      else { ctx.fillRect(-.022, -.7, .044, .16); }
      ctx.restore();
    }
    // 日期窗(顯示今天日期)
    rr(.5, -.068, .18, .136, .012); ctx.fillStyle = '#efe9da'; ctx.fill();
    ctx.strokeStyle = '#c8a667'; ctx.lineWidth = .012; ctx.stroke();
    label(date, .59, 0, .1, '700 100px ' + SERIF, '#14181d', 0);
    // 字標
    label('BarthON', 0, -.34, .135, '600 100px ' + SERIF, IVORY, .04);
    label('TIMEPIECES', 0, -.245, .034, '400 100px ' + SANS, 'rgba(200,166,103,.95)', .42);
    // 小秒針盤
    ctx.save(); ctx.translate(0, .4);
    circle(.2); ctx.fillStyle = radial(0,0,.02,.2,[[0,'#101924'],[1,'#05080d']]); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = .004;
    for (var r = .035; r < .19; r += .022){ circle(r); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(200,166,103,.8)'; ctx.lineWidth = .008; circle(.2); ctx.stroke();
    ticks(12, .185, .165, .005, 'rgba(244,241,234,.8)', function(k){ return k % 3 !== 0; });
    ticks(4, .185, .15, .01, 'rgba(244,241,234,.8)');
    ctx.save(); ctx.rotate(secs / 60 * TAU);
    ctx.strokeStyle = '#e8cf92'; ctx.lineWidth = .009; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, .04); ctx.lineTo(0, -.155); ctx.stroke(); ctx.restore();
    circle(.016); ctx.fillStyle = '#e8cf92'; ctx.fill();
    ctx.restore();
    // 時針、分針
    dauphine(mins / 720 * TAU, .46, .046, .1);
    dauphine((mins % 60) / 60 * TAU, .7, .034, .12);
    circle(.04); ctx.fillStyle = radial(-.01,-.01,.003,.04,[[0,'#fff3d2'],[1,'#8c6c31']]); ctx.fill();
    circle(.011); ctx.fillStyle = '#3a2a0e'; ctx.fill();
    // 鏡面反光
    ctx.save(); circle(.8); ctx.clip();
    var sh = lerp(-.5, .7, pp);
    var g = ctx.createLinearGradient(-1 + sh, -1, .1 + sh, .5);
    g.addColorStop(0,'rgba(255,255,255,0)'); g.addColorStop(.42,'rgba(255,255,255,.11)');
    g.addColorStop(.56,'rgba(255,255,255,.03)'); g.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(-1,-1,2,2);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = .012; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(0,0,.965,-2.55,-1.5); ctx.stroke();
  }

  function draw(){
    ctx.setTransform(DPR,0,0,DPR,0,0);
    var cam = camera(p), S = S0 * cam.z;
    // 指針 = 現在的真實時間 + 捲動造成的偏移(停下後偏移歸零,指針轉回正確時間)
    var d = new Date(), secs = d.getSeconds() + d.getMilliseconds() / 1000;
    var mins = d.getHours() * 60 + d.getMinutes() + secs / 60 + offset, date = String(d.getDate());

    if (r3 && window.__introWatch3DFailed) r3 = null;             // WebGL 中途失效:退回平面版
    if (!r3 && window.__introWatch3D && !window.__introWatch3DFailed){ r3 = window.__introWatch3D; r3.resize(W, H, DPR); mix = 0; }
    if (r3){
      // 擬真版:3D 畫在下層,這張畫布清空,只負責疊在上面的暗角
      ctx.clearRect(0,0,W,H);
      r3.render({ mins: mins, secs: secs, date: date, i: cam.i, e: cam.e, z: cam.z, fx: cam.fx, fy: cam.fy, ax: cam.ax, ay: cam.ay,
                  W: W, H: H, S0: S0, t: performance.now() / 1000, still: reduce });
      if (mix < 1){ ctx.fillStyle = 'rgba(7,11,16,' + (1 - mix).toFixed(3) + ')'; ctx.fillRect(0,0,W,H); }
    } else {
      ctx.fillStyle = '#070b10'; ctx.fillRect(0,0,W,H);
      if (!(want3d && !window.__introWatch3DFailed && performance.now() - t0 < WAIT3D)){
        unit = S * DPR;
        ctx.translate(cam.ax * W - cam.fx * S, cam.ay * H - cam.fy * S);
        ctx.scale(S, S);
        var glow = ctx.createRadialGradient(0,0,.5, 0,0,3.6);
        glow.addColorStop(0,'rgba(200,166,103,.26)'); glow.addColorStop(.4,'rgba(200,166,103,.08)'); glow.addColorStop(1,'rgba(200,166,103,0)');
        ctx.fillStyle = glow; ctx.fillRect(-4,-4,8,8);
        drawWatch(mins, secs, p, date);
        ctx.setTransform(DPR,0,0,DPR,0,0);
      }
    }

    // 第五段:有主理人照片時,手錶淡出、照片淡入
    var own = (ownerImg && ownerImg.complete && ownerImg.naturalWidth > 0) ? cam.last : 0;
    if (own > 0){ ctx.fillStyle = 'rgba(7,11,16,' + own.toFixed(3) + ')'; ctx.fillRect(0,0,W,H); }
    if (owner && Math.abs(own - ownerShown) > .004){
      ownerShown = own;
      owner.style.opacity = own.toFixed(3);
      owner.style.setProperty('--rise', ((1 - own) * 28).toFixed(1) + 'px');
    }

    var v = ctx.createRadialGradient(W/2, H/2, Math.min(W,H) * .35, W/2, H/2, Math.max(W,H) * .78);
    v.addColorStop(0,'rgba(4,6,9,0)'); v.addColorStop(1,'rgba(4,6,9,.82)');
    ctx.fillStyle = v; ctx.fillRect(0,0,W,H);

    // 特寫時壓暗文字那一側,錶面不搶標題
    var close = clamp((cam.z - 1.15) / 1.2, 0, 1);
    if (close > 0){
      var wide = W >= 760;
      var dm = wide ? ctx.createLinearGradient(0,0,W,0) : ctx.createLinearGradient(0,0,0,H);
      dm.addColorStop(0, 'rgba(7,11,16,' + (.94 * close).toFixed(3) + ')');
      dm.addColorStop(wide ? .36 : .3, 'rgba(7,11,16,' + (.9 * close).toFixed(3) + ')');
      dm.addColorStop(wide ? .62 : .52, 'rgba(7,11,16,0)');
      ctx.fillStyle = dm; ctx.fillRect(0,0,W,H);
    }
    setActive(Math.min(SEGS, Math.floor(cam.seg + .36)));
  }

  function frame(now){
    if (!running) return;
    var dt = Math.min((now - last) / 1000, .1); last = now;
    var prev = p, moving = false;
    p = reduce ? target : p + (target - p) * (1 - Math.exp(-dt * 5.5));
    if (!reduce){
      offset += (p - prev) * SPIN;                               // 捲動時指針跟著轉(往下捲往前、往上捲往後)
      moving = now - lastScroll < 220 || Math.abs(target - p) > .0015;
      if (moving) stopAt = -1;
      else if (offset !== 0){                                    // 停下來:先停一下,再緩緩轉回正確時間(不要一放開就回彈)
        if (stopAt < 0) stopAt = now;
        var rest = (now - stopAt) / 1000;                        // 用真實經過的時間算,畫面卡頓時等待也不會被拉長
        if (rest > BACK_WAIT){
          var k = Math.min((rest - BACK_WAIT) / BACK_RAMP, 1); k = k * k * (3 - 2 * k);
          offset *= Math.exp(-dt * BACK_RATE * k);
          if (Math.abs(offset) < .02) offset = 0;
        }
      }
    }
    var fading = r3 && mix < 1;
    if (fading) mix = Math.min(1, mix + dt / .8);                // 3D 就緒後淡入
    // 靜止時只有秒針在走(3D 版另有極緩的鏡頭晃動),降到約 20~30fps 省電
    if (moving || fading || offset !== 0 || Math.abs(p - prev) > 1e-5 || now - lastDraw >= (r3 ? 33 : 50)){ draw(); lastDraw = now; }
    requestAnimationFrame(frame);
  }
  function start(){ if (!running){ running = true; last = performance.now(); requestAnimationFrame(frame); } }

  // 左側進度點:跳到對應段落
  railItems.forEach(function(li, i){
    var b = li.querySelector('button'); if (!b) return;
    b.addEventListener('click', function(){
      var total = intro.offsetHeight - H;
      var y = intro.getBoundingClientRect().top + window.scrollY + total * (i / SPAN) + 2;
      window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
    });
  });

  window.addEventListener('scroll', function(){ lastScroll = performance.now(); readScroll(); }, { passive: true });
  window.addEventListener('resize', function(){ resize(); readScroll(); });
  if ('IntersectionObserver' in window){
    new IntersectionObserver(function(es){ if (es[0].isIntersecting) start(); else running = false; }).observe(intro);
  }
  if (document.fonts && document.fonts.load){
    ['600 20px "Cormorant Garamond"','700 20px "Cormorant Garamond"','400 20px "Noto Sans TC"'].forEach(function(f){ document.fonts.load(f); });
  }

  resize(); readScroll(); p = target;
  last = performance.now(); requestAnimationFrame(frame);
})();
