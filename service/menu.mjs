export const MENU_URL = 'https://menu.rally.example/ember'

export const MENU_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ember · Sample dinner menu</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#3a261c;background:#f8f2e7;font:16px Arial,sans-serif}
main{width:min(92%,900px);margin:0 auto}
header,footer,.line,section{display:flex;align-items:center;justify-content:space-between}
header,footer{font:bold 13px Arial,sans-serif;letter-spacing:1.6px;text-transform:uppercase;padding:18px 0}
header{border-bottom:1px solid #c9b9a2}header span:first-child{color:#ac4024}
section{padding:22px 0;gap:12px}
h1,h2{margin:0;font:normal 86px/.9 Georgia,serif;letter-spacing:-.05em}
h2,b{font:normal 36px/1.1 Georgia,serif;letter-spacing:-.035em}
.sun{position:relative;overflow:hidden;height:76px;width:152px;border-radius:100px 100px 0 0;background:#d34b25}
.sun:after{content:'';position:absolute;inset:30% 0 0;background:repeating-linear-gradient(transparent 0 7px,#f8f2e7 7px 10px)}
article{border:1px solid #c9b9a2;border-radius:12px;padding:20px 24px;margin-bottom:12px;background:#fffcf6;outline:none}
article:focus{box-shadow:inset 0 0 0 2px #c34c2d;border-color:#c34c2d}
p{margin:6px 0 16px;color:#745c4d;font-size:17px}
b{color:#a63616}.times{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
time{padding:7px 12px;border:1px solid #e6dace;border-radius:30px;font-weight:bold}
small{font-size:15px;margin-left:auto}footer{padding-top:6px;color:#785b4a;font-size:11px}
@media(max-width:600px){
  h1{font-size:58px}.sun{width:90px;height:45px}h2,b{font-size:26px}
  article{padding:20px 16px}.times{gap:5px}time{font-size:14px;padding:7px 8px}small{width:100%;margin-top:5px}
  header,footer{font-size:10px;gap:12px;letter-spacing:1px}footer span:last-child{text-align:right}
}
</style></head>
<body><main>
<header><span>Sample restaurant</span><span>Dinner &nbsp; / &nbsp; Menu</span></header>
<section><h1>Ember</h1><div class="sun" aria-hidden="true"></div></section>
<article tabindex="-1">
<div class="line"><h2>Set menu</h2><b>€18</b></div>
<p>Wood-fired flatbread, charred squash and citrus cake</p>
<div class="times"><time>18:00</time><time>18:30</time><time>19:00</time><time>19:30</time><time>20:00</time><small>60 min</small></div>
</article>
<article tabindex="-1">
<div class="line"><h2>Early menu</h2><b>€15</b></div>
<p>Roast tomato soup and wild mushroom risotto</p>
<div class="times"><time>18:00</time><time>18:30</time><small>60 min</small></div>
</article>
<footer><span>Prices per guest</span><span>Demo only · No reservations</span></footer>
</main></body></html>`
