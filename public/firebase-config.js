// BarthON 共用 Firebase 設定 — admin.html / console.html / index.html 共用此一份
// measurementId 與 Firebase Web App 對齊；前台 GA4 走 public/ga4.js（gtag），
// 不在此共用檔初始化 Firebase Analytics，以免 /console、/admin 誤送 hit。
export const firebaseConfig = {
  apiKey:            "AIzaSyALTT3yHyEEOoD5jPoe4dkSNC2VJ2Mw3rI",
  authDomain:        "barthon-watch.firebaseapp.com",
  projectId:         "barthon-watch",
  storageBucket:     "barthon-watch.firebasestorage.app",
  messagingSenderId: "324106141927",
  appId:             "1:324106141927:web:e69561d4115b7faf3de242",
  measurementId:     "G-KY4QDSVR3V"
};
