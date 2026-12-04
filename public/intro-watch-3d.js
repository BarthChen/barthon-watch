/* BarthON 首頁開場的擬真版手錶:用 three.js 即時渲染的 3D 正裝錶。
 * 這個檔案只負責「畫」;捲動、段落、指針時間都由 intro-watch.js 控制,
 * 每一格呼叫 window.__introWatch3D.render(state)。
 * 載入或建立失敗時設定 window.__introWatch3DFailed,intro-watch.js 會改用平面版。
 * 模型單位:錶殼半徑 = 1;+Z 朝向觀眾、+Y 是 12 點方向、Z=0 是面盤表面。 */
(async function(){
  var stage = document.getElementById('stage'), cv2d = document.getElementById('watch');
  if (!stage || !cv2d) return;
  var THREE;
  if (navigator.connection && navigator.connection.saveData){ window.__introWatch3DFailed = true; return; }   // 省流量模式:用平面版
  try { THREE = await import('./vendor/three.module.min.js'); }
  catch (e) { window.__introWatch3DFailed = true; return; }
  try { window.__introWatch3D = build(); }
  catch (e) { if (window.console) console.warn('intro 3D 停用:', e); window.__introWatch3DFailed = true; }

  function build(){
    var TAU = Math.PI * 2, DEG = Math.PI / 180;
    var small = Math.min(window.innerWidth, window.innerHeight) < 700;
    var canvas = document.createElement('canvas');
    canvas.id = 'watch3d'; canvas.setAttribute('aria-hidden', 'true');
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
    camera.up.set(0, 1, 0);

    /* ---------- 攝影棚環境:暗房 + 幾片柔光箱,金屬與鏡面的反光都來自這裡 ---------- */
    (function(){
      var env = new THREE.Scene();
      env.add(new THREE.Mesh(new THREE.BoxGeometry(70, 70, 70), new THREE.MeshBasicMaterial({ color: 0x14161b, side: THREE.BackSide })));
      // 柔光箱:中央亮、邊緣漸暗,反光才有層次而不是一塊死白
      function soft(dir){
        var c = document.createElement('canvas'); c.width = c.height = 128;
        var x = c.getContext('2d'), g;
        if (dir === 'sweep'){ g = x.createLinearGradient(0, 0, 128, 128); g.addColorStop(0, '#ffffff'); g.addColorStop(.45, '#8a8a8a'); g.addColorStop(1, '#1c1c1c'); }
        else { g = x.createRadialGradient(64, 64, 8, 64, 64, 90); g.addColorStop(0, '#ffffff'); g.addColorStop(.6, '#d8d8d8'); g.addColorStop(1, '#3a3a3a'); }
        x.fillStyle = g; x.fillRect(0, 0, 128, 128);
        var t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
      }
      var box = soft('box'), sweep = soft('sweep');
      function panel(w, h, pos, hex, k, map){
        var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), map: map || box, side: THREE.DoubleSide }));
        m.position.set(pos[0], pos[1], pos[2]); m.lookAt(0, 0, 0); env.add(m);
      }
      panel(30, 30, [0, 0, 22], 0xfff4e6, 1.25, sweep);  // 鏡頭後方的大片漸層天幕:平面(錶圈頂、指針、時標)才不會死黑
      panel(12, 12, [-10.5, 10.5, 7], 0xfff0dc, 7);       // 主燈:左上方的大柔光箱(放得夠側,特寫鏡頭才不會在鏡面上照出整片白光)
      panel(3, 18, [14, 2, 7], 0xdfe9ff, 6);             // 右側冷色條燈
      panel(18, 3.5, [0, -14, 6], 0xffdcae, 4);          // 下方暖色補光
      panel(20, 3.5, [0, 15, 0], 0xffffff, 4);           // 後上方輪廓光
      panel(3, 12, [-15, -3, 4], 0xffe7c4, 3.5);         // 左側暖色條燈
      var pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(env, 0.03).texture;
      pm.dispose();
    })();

    var key = new THREE.DirectionalLight(0xfff1de, 2.0);
    key.position.set(-4.4, 5.6, 4.2);   // 夠側:特寫時鏡面才不會正好反射到這盞燈而出現一顆白色光斑
    key.castShadow = true;
    key.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
    key.shadow.camera.left = -1.5; key.shadow.camera.right = 1.5; key.shadow.camera.top = 1.5; key.shadow.camera.bottom = -1.5;
    key.shadow.camera.near = 2; key.shadow.camera.far = 14;
    key.shadow.bias = -0.0006; key.shadow.normalBias = 0.004; key.shadow.radius = 4;
    scene.add(key);

    var watch = new THREE.Group(); scene.add(watch);

    /* ---------- 小工具 ---------- */
    function tex(w, h, paint, srgb){
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      paint(c.getContext('2d'), w, h);
      var t = new THREE.CanvasTexture(c);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      return t;
    }
    var seed = 11;
    function rnd(){ seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    // 以 Z 為軸的旋轉體(pts 為 [半徑, 高度])
    function lathe(pts, seg){
      var g = new THREE.LatheGeometry(pts.map(function(p){ return new THREE.Vector2(p[0], p[1]); }), seg || 128);
      g.rotateX(Math.PI / 2);
      return g;
    }
    function roundRect(w, h, r){
      var s = new THREE.Shape(), x = -w / 2, y = -h / 2;
      s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
      s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
      s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
      return s;
    }
    function add(geo, mat, opt){
      var m = new THREE.Mesh(geo, mat); opt = opt || {};
      if (opt.pos) m.position.set(opt.pos[0], opt.pos[1], opt.pos[2]);
      if (opt.rz) m.rotation.z = opt.rz;
      m.castShadow = !!opt.cast; m.receiveShadow = !!opt.receive;
      (opt.parent || watch).add(m); return m;
    }
    // 把許多小矩形(刻度)合成一個幾何:[cx, cy, 寬, 長, 旋轉角]
    function quads(list, z){
      var pos = [], nor = [];
      list.forEach(function(q){
        var c = Math.cos(q[4]), s = Math.sin(q[4]), hw = q[2] / 2, hl = q[3] / 2;
        var P = [[-hw,-hl],[hw,-hl],[hw,hl],[-hw,-hl],[hw,hl],[-hw,hl]];
        P.forEach(function(v){ pos.push(q[0] + v[0]*c - v[1]*s, q[1] + v[0]*s + v[1]*c, z); nor.push(0, 0, 1); });
      });
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return g;
    }

    // 擠出幾何預設每個面各自一個法線(曲面會出現一條條色帶):把夾角小於 deg 的相鄰面法線平均,曲面變平滑、稜線保留
    function smooth(g, deg){
      var p = g.attributes.position, n = p.count, cos = Math.cos(deg * DEG), fn = new Float32Array(n * 3), map = {}, keys = [];
      var a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), i, k;
      for (i = 0; i < n; i += 3){
        a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); b.cross(c);
        if (b.lengthSq() > 0) b.normalize();
        for (k = 0; k < 3; k++){
          fn[(i + k) * 3] = b.x; fn[(i + k) * 3 + 1] = b.y; fn[(i + k) * 3 + 2] = b.z;
          var key = Math.round(p.getX(i + k) * 2e4) + '_' + Math.round(p.getY(i + k) * 2e4) + '_' + Math.round(p.getZ(i + k) * 2e4);
          keys[i + k] = key; (map[key] = map[key] || []).push(i + k);
        }
      }
      var out = new Float32Array(n * 3);
      for (i = 0; i < n; i++){
        var x = 0, y = 0, z = 0, nx = fn[i * 3], ny = fn[i * 3 + 1], nz = fn[i * 3 + 2], list = map[keys[i]];
        for (k = 0; k < list.length; k++){
          var j = list[k] * 3;
          if (nx * fn[j] + ny * fn[j + 1] + nz * fn[j + 2] >= cos){ x += fn[j]; y += fn[j + 1]; z += fn[j + 2]; }
        }
        var l = Math.sqrt(x * x + y * y + z * z) || 1;
        out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
      }
      g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
      return g;
    }

    /* ---------- 材質 ---------- */
    var GOLD = 0xe2b866;
    var goldPolish = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.13 });
    var goldSatin  = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.34 });
    var goldInner  = new THREE.MeshStandardMaterial({ color: 0xc9a253, metalness: 1, roughness: 0.3 });
    var goldKnurl  = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.2, flatShading: true });
    var goldHand   = new THREE.MeshStandardMaterial({ color: 0xecc577, metalness: 1, roughness: 0.16, side: THREE.DoubleSide });
    var ivoryPrint = new THREE.MeshStandardMaterial({ color: 0xf1ede2, metalness: 0, roughness: 0.55 });

    /* ---------- 錶殼、錶圈、內圈 ---------- */
    add(lathe([[0,-.42],[.88,-.42],[.975,-.37],[1.02,-.24],[1.02,-.03],[.995,.05],[.97,.085]]), goldSatin, { cast: true });
    add(lathe([[.97,.085],[.985,.115],[.972,.15],[.94,.182],[.89,.2],[.855,.203],[.84,.195],[.836,.165]]), goldPolish);
    add(lathe([[.836,.165],[.828,.1],[.812,.03],[.802,0]]), goldInner, { receive: true });   // 錶圈與內圈不投影,面盤才不會被一大片弧形陰影蓋住

    /* ---------- 錶耳(四支):以側面輪廓擠出,頂面順著弧線往下彎 ---------- */
    (function(){
      var sh = new THREE.Shape();                       // 輪廓座標:(往外的距離 y, 高度 z)
      sh.moveTo(.73, .055); sh.lineTo(.8, .055);
      sh.bezierCurveTo(.98, .05, 1.14, -.04, 1.215, -.25);
      sh.quadraticCurveTo(1.235, -.33, 1.2, -.385);
      sh.quadraticCurveTo(1.0, -.42, .73, -.4);
      sh.lineTo(.73, .055);
      var g = new THREE.ExtrudeGeometry(sh, { depth: .13, bevelEnabled: true, bevelThickness: .024, bevelSize: .022, bevelSegments: 4, curveSegments: 28 });
      smooth(g, 38);
      g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
      [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(function(k){
        var m = add(g, goldPolish, { pos: [.535 * k[0], 0, 0], cast: true });
        m.scale.set(k[0], k[1], 1);
      });
    })();

    /* ---------- 錶冠 ---------- */
    (function(){
      var g = new THREE.CylinderGeometry(.108, .108, .14, 30, 1); g.rotateZ(Math.PI / 2);
      add(g, goldKnurl, { pos: [1.1, 0, -.15], cast: true });
      var cap = new THREE.CylinderGeometry(.09, .104, .03, 30, 1); cap.rotateZ(-Math.PI / 2);
      add(cap, goldPolish, { pos: [1.185, 0, -.15] });
      var stem = new THREE.CylinderGeometry(.06, .06, .08, 20, 1); stem.rotateZ(Math.PI / 2);
      add(stem, goldSatin, { pos: [1.02, 0, -.15] });
    })();

    /* ---------- 面盤:深藍太陽紋(用各向異性反光做出會隨光線轉動的放射光澤) ---------- */
    (function(){
      var colorMap = tex(1024, 1024, function(c, w, h){
        var g = c.createRadialGradient(w*.5, h*.5, 0, w*.5, h*.5, w*.5);
        g.addColorStop(0, '#31507c'); g.addColorStop(.6, '#213a60'); g.addColorStop(1, '#13233f');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        // 極細的放射髮絲紋
        c.translate(w/2, h/2);
        for (var i = 0; i < 1400; i++){
          var a = rnd() * TAU, l = .25 + rnd() * .75;
          c.strokeStyle = 'rgba(' + (rnd() < .5 ? '255,255,255' : '0,0,0') + ',' + (.015 + rnd() * .035) + ')';
          c.lineWidth = .6 + rnd();
          c.beginPath(); c.moveTo(Math.cos(a) * w * .02, Math.sin(a) * w * .02); c.lineTo(Math.cos(a) * w * .5 * l, Math.sin(a) * w * .5 * l); c.stroke();
        }
      }, true);
      // 各向異性方向圖:R、G = 切線方向(-sinθ, cosθ),B = 強度
      var aniso = tex(256, 256, function(c, w, h){
        var img = c.createImageData(w, h), d = img.data;
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++){
          var px = (x + .5) / w - .5, py = .5 - (y + .5) / h, a = Math.atan2(py, px), i = (y * w + x) * 4;
          d[i] = (-Math.sin(a) * .5 + .5) * 255; d[i+1] = (Math.cos(a) * .5 + .5) * 255; d[i+2] = 255; d[i+3] = 255;
        }
        c.putImageData(img, 0, 0);
      }, false);
      var dialMat = new THREE.MeshPhysicalMaterial({ map: colorMap, metalness: .55, roughness: .38, anisotropy: .85, anisotropyMap: aniso });
      add(new THREE.CircleGeometry(.806, 128), dialMat, { receive: true });
    })();

    /* ---------- 分鐘刻度(印刷) ---------- */
    (function(){
      var list = [], k, a;
      for (k = 0; k < 60; k++){
        a = k * TAU / 60;
        var five = k % 5 === 0, r0 = five ? .735 : .75, len = .775 - r0, rc = r0 + len / 2;
        list.push([Math.sin(a) * rc, Math.cos(a) * rc, five ? .011 : .005, len, -a]);
      }
      add(quads(list, .0012), ivoryPrint, { receive: true });
    })();

    /* ---------- 立體時標 ---------- */
    (function(){
      function baton(w, l){
        var g = new THREE.ExtrudeGeometry(roundRect(w - .012, l - .012, .003), { depth: .007, bevelEnabled: true, bevelThickness: .007, bevelSize: .007, bevelSegments: 3 });
        return smooth(g, 50);
      }
      var gLong = baton(.044, .16), gTwin = baton(.038, .17), gShort = baton(.044, .05);
      for (var k = 0; k < 12; k++){
        if (k === 3) continue;
        var a = k * TAU / 12, grp = new THREE.Group(); grp.rotation.z = -a; watch.add(grp);
        if (k === 0){
          add(gTwin, goldPolish, { parent: grp, pos: [-.03, .615, .0075], cast: true });
          add(gTwin, goldPolish, { parent: grp, pos: [.03, .615, .0075], cast: true });
        } else if (k === 6){ add(gShort, goldPolish, { parent: grp, pos: [0, .675, .0075], cast: true }); }
        else { add(gLong, goldPolish, { parent: grp, pos: [0, .62, .0075], cast: true }); }
      }
    })();

    /* ---------- 日期窗 ---------- */
    var dateTex, dateShown = '';
    function paintDate(str){
      dateShown = str;
      var c = dateTex.image, x = c.getContext('2d'), w = c.width, h = c.height;
      var g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#d9d2c0'); g.addColorStop(.25, '#f1ecdf'); g.addColorStop(1, '#f6f2e8');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      var sh = x.createLinearGradient(0, 0, w, 0); sh.addColorStop(0, 'rgba(0,0,0,.22)'); sh.addColorStop(.14, 'rgba(0,0,0,0)');
      x.fillStyle = sh; x.fillRect(0, 0, w, h);
      x.font = '700 ' + Math.round(h * .78) + 'px "Cormorant Garamond", Georgia, serif'; x.fillStyle = '#14181d'; x.textBaseline = 'alphabetic';
      var m = x.measureText(str), asc = m.actualBoundingBoxAscent || h * .5, desc = m.actualBoundingBoxDescent || 0;
      var l = m.actualBoundingBoxLeft || 0, r = m.actualBoundingBoxRight || m.width;
      x.fillText(str, w / 2 + (l - r) / 2, h / 2 + (asc - desc) / 2);
      dateTex.needsUpdate = true;
    }
    (function(){
      dateTex = tex(256, 192, function(){}, true);
      add(new THREE.PlaneGeometry(.156, .112), new THREE.MeshStandardMaterial({ map: dateTex, metalness: 0, roughness: .7 }), { pos: [.59, 0, .0015], receive: true });
      var s = roundRect(.19, .146, .014); s.holes.push(roundRect(.15, .106, .006));
      var g = new THREE.ExtrudeGeometry(s, { depth: .014, bevelEnabled: true, bevelThickness: .007, bevelSize: .005, bevelSegments: 2 });
      add(g, goldPolish, { pos: [.59, 0, .008], cast: true });
    })();

    /* ---------- 字標(印刷,獨立貼圖以保持特寫時銳利) ---------- */
    var wordTex = tex(1024, 400, function(){}, true);
    function paintWord(){
      var c = wordTex.image, x = c.getContext('2d'), w = c.width, h = c.height;
      x.clearRect(0, 0, w, h);
      function spaced(str, y, font, color, sp){
        x.font = font; x.fillStyle = color; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
        var ws = [], total = 0, i; for (i = 0; i < str.length; i++){ ws[i] = x.measureText(str[i]).width; total += ws[i] + (i ? sp : 0); }
        var px = w / 2 - total / 2; for (i = 0; i < str.length; i++){ x.fillText(str[i], px, y); px += ws[i] + sp; }
      }
      spaced('BarthON', 215, '600 190px "Cormorant Garamond", Georgia, serif', '#f4f1ea', 8);
      spaced('TIMEPIECES', 330, '400 50px "Noto Sans TC", sans-serif', '#d2ad63', 21);
      wordTex.needsUpdate = true;
    }
    paintWord();
    add(new THREE.PlaneGeometry(.72, .72 * 400 / 1024), new THREE.MeshStandardMaterial({ map: wordTex, transparent: true, depthWrite: false, metalness: 0, roughness: .5 }),
        { pos: [0, .285, .0014], receive: true });

    /* ---------- 小秒針盤 ---------- */
    var secHand;
    (function(){
      var g = new THREE.Group(); g.position.set(0, -.4, 0); watch.add(g);
      var t = tex(512, 512, function(c, w, h){
        var gr = c.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
        gr.addColorStop(0, '#16233a'); gr.addColorStop(1, '#0a1220'); c.fillStyle = gr; c.fillRect(0, 0, w, h);
        c.translate(w/2, h/2);
        for (var r = 10; r < w/2; r += 7){ c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 1.2; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
          c.strokeStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.arc(0, 0, r + 2.5, 0, TAU); c.stroke(); }
      }, true);
      add(new THREE.CircleGeometry(.2, 72), new THREE.MeshStandardMaterial({ map: t, metalness: .45, roughness: .5 }), { parent: g, pos: [0, 0, .0008], receive: true });
      add(new THREE.TorusGeometry(.2, .0065, 10, 96), goldPolish, { parent: g, pos: [0, 0, .004], cast: true });
      var list = [];
      for (var k = 0; k < 12; k++){ var a = k * TAU / 12, big = k % 3 === 0, r0 = big ? .15 : .165, len = .185 - r0, rc = r0 + len / 2;
        list.push([Math.sin(a) * rc, Math.cos(a) * rc, big ? .01 : .005, len, -a]); }
      add(quads(list, .0016), ivoryPrint, { parent: g, receive: true });
      secHand = new THREE.Group(); secHand.position.z = .022; g.add(secHand);
      add(new THREE.BoxGeometry(.009, .195, .005), goldHand, { parent: secHand, pos: [0, .0575, 0], cast: true });
      var cap = new THREE.CylinderGeometry(.016, .016, .012, 20); cap.rotateX(Math.PI / 2);
      add(cap, goldPolish, { parent: secHand, cast: true });
    })();

    /* ---------- 時針、分針:中央起稜的太子妃針,兩個斜面各自反光 ---------- */
    function dauphine(L, w, tail, h){
      var Lf = [-w,0,0], Rt = [w,0,0], T = [0,L,0], B = [0,-tail,0], C = [0,0,h], Cm = [0, L*.5, h*.55];
      var tri = [Lf,C,Cm, Lf,Cm,T, C,Rt,Cm, Cm,Rt,T, Lf,B,C, C,B,Rt], pos = [];
      tri.forEach(function(v){ pos.push(v[0], v[1], v[2]); });
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    }
    var hourHand = add(dauphine(.46, .046, .1, .011), goldHand, { pos: [0, 0, .03], cast: true });
    var minHand  = add(dauphine(.7, .034, .12, .0085), goldHand, { pos: [0, 0, .052], cast: true });
    (function(){
      var c = new THREE.CylinderGeometry(.04, .044, .03, 32); c.rotateX(Math.PI / 2);
      add(c, goldPolish, { pos: [0, 0, .068], cast: true });
      var d = new THREE.SphereGeometry(.04, 24, 12, 0, TAU, 0, Math.PI / 2); d.rotateX(Math.PI / 2); d.scale(1, 1, .3);
      add(d, goldPolish, { pos: [0, 0, .083] });
    })();

    /* ---------- 藍寶石鏡面:微弧,只加上反光 ---------- */
    (function(){
      var pts = [], n = 18;
      for (var i = n; i >= 0; i--){ var r = .838 * i / n; pts.push([r, .168 + .034 * (1 - Math.pow(r / .838, 2))]); }
      var glass = new THREE.MeshPhysicalMaterial({ color: 0x000000, metalness: 0, roughness: .02, ior: 1.77, specularIntensity: .55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      var m = add(lathe(pts, 96), glass);
      m.renderOrder = 5;
    })();

    /* ---------- 皮帶:有填充弧度、皮紋與車線 ---------- */
    (function(){
      var W = 256, H = 1536;
      var color = tex(W, H, function(c, w, h){
        c.fillStyle = '#3a2416'; c.fillRect(0, 0, w, h);
        for (var i = 0; i < 9000; i++){ c.fillStyle = 'rgba(' + (rnd() < .5 ? '0,0,0' : '120,80,45') + ',' + (.03 + rnd() * .07) + ')'; c.beginPath(); c.arc(rnd() * w, rnd() * h, .6 + rnd() * 2.4, 0, TAU); c.fill(); }
        var e = c.createLinearGradient(0, 0, w, 0); e.addColorStop(0, 'rgba(0,0,0,.6)'); e.addColorStop(.07, 'rgba(0,0,0,0)'); e.addColorStop(.93, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,.6)');
        c.fillStyle = e; c.fillRect(0, 0, w, h);
        c.strokeStyle = '#c9a469'; c.lineWidth = 3.4; c.lineCap = 'round'; c.setLineDash([15, 10]);
        [w * .1, w * .9].forEach(function(x){ c.beginPath(); c.moveTo(x, h * .04); c.lineTo(x, h); c.stroke(); });
      }, true);
      var bump = tex(W, H, function(c, w, h){
        c.fillStyle = '#808080'; c.fillRect(0, 0, w, h);
        for (var i = 0; i < 16000; i++){ var v = rnd() < .5 ? 40 : 200; c.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (.08 + rnd() * .16) + ')'; c.beginPath(); c.arc(rnd() * w, rnd() * h, .5 + rnd() * 1.8, 0, TAU); c.fill(); }
        c.lineCap = 'round';
        [w * .1, w * .9].forEach(function(x){
          c.setLineDash([]); c.strokeStyle = '#3c3c3c'; c.lineWidth = 9; c.beginPath(); c.moveTo(x, h * .04); c.lineTo(x, h); c.stroke();
          c.setLineDash([15, 10]); c.strokeStyle = '#f0f0f0'; c.lineWidth = 3.4; c.beginPath(); c.moveTo(x, h * .04); c.lineTo(x, h); c.stroke();
        });
      }, false);
      var mat = new THREE.MeshStandardMaterial({ map: color, bumpMap: bump, bumpScale: 1.6, metalness: 0, roughness: .62 });
      [0, Math.PI].forEach(function(rz){
        var g = new THREE.PlaneGeometry(1, 7, 14, 70), p = g.attributes.position;
        for (var i = 0; i < p.count; i++){
          var u = p.getX(i), s = p.getY(i) + 3.5, half = .495 - .07 * Math.min(s / 2.6, 1);
          p.setXYZ(i, u * 2 * half, .84 + s, -.2 + .075 * Math.cos(u * Math.PI) - .016 * s * s);
        }
        g.computeVertexNormals();
        add(g, mat, { rz: rz });
      });
    })();

    /* ---------- 背景暖光與落影 ---------- */
    (function(){
      var glow = tex(256, 256, function(c, w, h){
        var g = c.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
        g.addColorStop(0, 'rgba(200,166,103,.34)'); g.addColorStop(.35, 'rgba(200,166,103,.12)'); g.addColorStop(1, 'rgba(200,166,103,0)');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
      }, true);
      var m1 = add(new THREE.PlaneGeometry(11, 11), new THREE.MeshBasicMaterial({ map: glow, transparent: true, depthWrite: false, toneMapped: false }), { pos: [0, 0, -1.4] });
      m1.renderOrder = -2;
      var shadow = tex(256, 256, function(c, w, h){
        var g = c.createRadialGradient(w/2, h/2, w*.2, w/2, h/2, w/2);
        g.addColorStop(0, 'rgba(0,0,0,.75)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
      }, true);
      var m2 = add(new THREE.PlaneGeometry(3.6, 3.6), new THREE.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false, toneMapped: false }), { pos: [.12, -.16, -.6] });
      m2.renderOrder = -1;
    })();

    /* ---------- 鏡頭:五段的俯角(th,離正上方幾度)與方位(ph) ---------- */
    var TH = [9, 34, 36, 36, 8], PH = [-90, -92, -148, -24, -90];
    paintDate(String(new Date().getDate()));
    // 字型載入後重畫一次貼圖(否則會停在備用字型)
    if (document.fonts && document.fonts.load){
      Promise.all([document.fonts.load('700 40px "Cormorant Garamond"'), document.fonts.load('600 40px "Cormorant Garamond"'), document.fonts.load('400 40px "Noto Sans TC"')])
        .then(function(){ paintWord(); paintDate(dateShown); }, function(){});
    }

    var tan = Math.tan(camera.fov * DEG / 2), tgt = new THREE.Vector3();
    function resize(W, H, DPR){
      renderer.setPixelRatio(Math.min(DPR, small ? 1.75 : 2));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
    }
    function render(s){
      // 指針
      hourHand.rotation.z = -s.mins / 720 * TAU;
      minHand.rotation.z = -(s.mins % 60) / 60 * TAU;
      secHand.rotation.z = -s.secs / 60 * TAU;
      if (s.date !== dateShown) paintDate(s.date);
      // 鏡頭
      var th = (TH[s.i] + (TH[s.i + 1] - TH[s.i]) * s.e + (s.still ? 0 : 1.4 * Math.sin(s.t * .43))) * DEG;
      var ph = (PH[s.i] + (PH[s.i + 1] - PH[s.i]) * s.e + (s.still ? 0 : 7 * Math.sin(s.t * .29))) * DEG;
      var d = (s.H / s.S0) / (2 * tan) / s.z;
      tgt.set(s.fx, -s.fy, 0);
      camera.position.set(tgt.x + Math.sin(th) * Math.cos(ph) * d, tgt.y + Math.sin(th) * Math.sin(ph) * d, Math.cos(th) * d);
      camera.lookAt(tgt);
      camera.setViewOffset(s.W, s.H, (.5 - s.ax) * s.W, (.5 - s.ay) * s.H, s.W, s.H);
      renderer.render(scene, camera);
    }

    canvas.addEventListener('webglcontextlost', function(){ window.__introWatch3DFailed = true; canvas.style.display = 'none'; });
    stage.insertBefore(canvas, cv2d);
    return { resize: resize, render: render, canvas: canvas };
  }
})();
