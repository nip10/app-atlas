import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomic } from './runs.ts'
import type { Review, Row } from './compare.ts'

const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const uri = (file: string) => 'data:image/webp;base64,' + readFileSync(file).toString('base64')
const name = (s: string) => (s === 'ios' ? 'iOS' : esc(s.replaceAll('-', ' ')))
const flagged = (r: Row) => r.captures.some((c) => c.missing.length) || r.differences.length > 0

function renderRow(review: Review, r: Row, i: number) {
  const tracks =
    r.captures.length <= 4
      ? r.captures.map((c) => (c.width > c.height ? '1.75fr' : '1fr')).join(' ')
      : 'repeat(3,1fr)'
  const columns = r.captures
    .map((c) => {
      const alt = esc(c.profile + ' / ' + r.screen)
      const changes = !review.baseline
        ? ''
        : !c.prior
          ? 'No baseline'
          : c.changed
            ? 'Image changed'
            : 'Identical image'
      const status = c.missing.map((item) => `<div class="warn">Check for “${esc(item)}”</div>`).join('')
      const previous =
        c.prior && c.changed
          ? `<button class="prev" data-prev="${uri(c.prior)}">View previous</button>`
          : ''
      return `<article><header><b>${c.profile === 'ios' ? 'iOS' : name(c.profile[0].toUpperCase() + c.profile.slice(1))}</b><small>${review.platforms[c.profile] === 'web' ? 'web' : 'native'} · ${c.width} × ${c.height}</small></header>
    <button class="shot" aria-label="Enlarge ${alt}"><img src="${uri(c.image)}" alt="${alt}" loading="lazy"></button>
    ${status}<footer>${esc(changes)}${previous}</footer></article>`
    })
    .join('')
  return `<section id="s${i}" data-flagged="${flagged(r)}"><div class="eyebrow">${String(i + 1).padStart(2, '0')} &nbsp; / &nbsp; ${esc(r.title)}</div>
  <h2>${name(r.screen)}</h2><div class="grid" style="--tracks:${tracks}">${columns}</div>
  ${r.differences.map((d) => `<p class="warn">“${esc(d.label)}” detected on ${esc(d.seenOn.join(', '))} only</p>`).join('')}
  ${r.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}</section>`
}

export function report(r: Review) {
  const file = join(r.dir, r.baseline ? 'report-vs-' + r.baseline + '.html' : 'report.html')
  const nav = r.rows
    .map(
      (row, i) =>
        `<a href="#s${i}" data-flagged="${flagged(row)}"><span>${new Set(r.rows.map((x) => x.journey)).size > 1 ? esc(row.title) + ' / ' : ''}${name(row.screen)}</span>${flagged(row) ? '<i aria-label="Review"></i>' : ''}</a>`,
    )
    .join('')
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <title>${esc(r.project)} · App Atlas</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f6f7f5;color:#1b302c;font:15px/1.5 system-ui,sans-serif}
  main{max-width:1680px;margin:auto;padding:32px 5vw 80px}header,.bar,nav,footer,.metrics{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  header,.bar,footer{justify-content:space-between}small,footer,.note{color:#5d6e69;font-size:13px}
  .brand,.eyebrow{font:bold 12px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.1em;color:#387164}
  .brand{display:flex;align-items:center;gap:10px}.mark{width:24px;height:24px;border:6px double #167665;border-radius:6px;transform:rotate(12deg)}
  h1,h2,nav a{text-transform:capitalize}h1{font-size:clamp(34px,4vw,60px);letter-spacing:-.05em;line-height:1.12;margin:28px 0 12px}
  h2{font-size:28px;letter-spacing:-.035em;margin:2px 0 20px}.metrics{gap:24px;color:#52675f}.metrics strong{color:#113c32}
  nav{margin-top:24px;border-block:1px solid #d5dfda;position:sticky;top:0;max-height:24vh;overflow:auto;padding:14px 0;background:#f6f7f5;z-index:1}
  nav a,button{font:inherit;color:inherit;cursor:pointer}nav a{display:flex;align-items:center;text-decoration:none;padding:6px 14px;border:1px solid #d0dad6;border-radius:24px;background:white}
  nav a:hover,nav a.active{background:#173e35;color:white}i{width:8px;height:8px;background:#ee9b40;border-radius:50%;margin-left:10px}
  label{margin-left:auto;cursor:pointer}input{accent-color:#167665}section{padding:36px 0;scroll-margin-top:78px;border-bottom:1px solid #d5dfda}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:18px}
  article{background:#fff;border:1px solid #dde4df;border-radius:16px;padding:18px;min-width:0;box-shadow:0 3px 5px #0e312905}
  button{border:0;background:none;padding:0}.shot{width:100%;margin-top:14px;background:#e8edea;border-radius:9px;display:grid;place-items:center;cursor:zoom-in}
  img{max-width:100%;display:block}.shot img{width:100%;height:clamp(310px,40vw,540px);object-fit:contain}
  .warn{padding:9px 14px;border-radius:8px;background:#fff0d9;color:#864111;font-size:14px;margin:12px 0 0}
  footer:not(:empty){margin-top:8px}.prev{text-decoration:underline}dialog{border:none;background:none;max-width:99vw;padding:0;cursor:zoom-out}
  dialog img{max-height:92vh}dialog::backdrop{background:#0b211fdf}dialog button{position:fixed;top:12px;right:14px;background:white;border-radius:20px;padding:6px 15px}
  .only [data-flagged=false]{display:none}#empty{padding:32px 0}
  @media(min-width:1200px){.grid{grid-template-columns:var(--tracks)}}
  @media(max-width:670px){nav{position:static}section{scroll-margin:0}label{margin-left:0}.shot img{height:auto;max-height:590px}}
  </style><main><div class="bar"><div class="brand"><div class="mark"></div>App Atlas</div><small>${esc(r.created.slice(0, 16).replace('T', ' '))} UTC · ${esc(r.git.commit?.slice(0, 8) ?? 'local')}${r.git.dirty ? ' + edits' : ''}${r.partial ? ' · partial capture' : ''}</small></div>
  <h1>${name(r.project)} <span style="font-weight:350">/ Parity</span></h1>
  <div class="metrics"><span><strong>${r.rows.length}</strong> screens</span><span><strong>${r.profiles.length}</strong> profiles</span>
  <span><strong>${r.missing}</strong> potential gaps</span><span><strong>${r.differences}</strong> other action differences</span></div>
  <p class="note">Review missing labels and controls against the screenshots. A match in the UI tree does not verify behavior or layout.</p>
  ${r.baseline ? '<p>Compared with ' + esc(r.baseline) + '</p>' : ''}
  <nav>${nav}<label><input id="filter" type="checkbox"> Only screens to review</label></nav>
  <div id="empty" hidden>No flagged screens. Visual review is still recommended.</div>
  ${r.rows.map((row, i) => renderRow(r, row, i)).join('')}</main>
  <dialog><img alt="Expanded capture"><button>Close</button></dialog>
  <script>
  const dialog=document.querySelector('dialog'), filter=document.querySelector('#filter')
  document.querySelectorAll('article button').forEach(button=>button.onclick=()=>{
    dialog.querySelector('img').src=button.dataset.prev||button.querySelector('img').src
    dialog.showModal()
  })
  dialog.onclick=()=>dialog.close()
  filter.onchange=()=>{
    document.body.classList.toggle('only',filter.checked)
    document.querySelector('#empty').hidden=!filter.checked||!!document.querySelector('section[data-flagged=true]')
  }
  function mark(){document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash===location.hash))}
  window.onhashchange=mark;mark()
  </script></html>`
  atomic(file, html)
  return { file, id: r.id, missing: r.missing, differences: r.differences }
}
