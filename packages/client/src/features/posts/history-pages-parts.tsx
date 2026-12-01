export const historyPageCss = `
  :root { color-scheme: light dark; font-size: 1rem; line-height: 1.65; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color:CanvasText; background:Canvas; }
  * { box-sizing:border-box; }
  body { margin:0; }
  a { color:inherit; text-underline-offset:.2em; }
  header, main { max-width:1120px; margin:auto; padding:16px 20px; }
  header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; border-bottom:1px solid color-mix(in srgb,CanvasText 16%,Canvas); }
  header a { font-weight:700; text-decoration:none; }
  nav { display:flex; flex-wrap:wrap; gap:12.8px; }
  main { max-width:928px; padding-top:clamp(24px,4vw,48px); }
  h1 { line-height:1.2; letter-spacing:-.025em; }
  .meta { color:GrayText; font-size:.9rem; }
  .notice { border-left:3px solid color-mix(in srgb,CanvasText 35%,Canvas); padding:7.2px 12.8px; }
  .revision, .frame { margin:16px 0; border:1px solid color-mix(in srgb,CanvasText 18%,Canvas); border-radius:12px; }
  summary { cursor:pointer; padding:16px; }
  summary span { display:block; color:GrayText; font-size:.88rem; }
  .revision-body, .frame-body { padding:0 16px 16px; overflow-wrap:anywhere; }
  .revision-body > div, .frame-body > div { line-height:1.8; }
  .forms { display:flex; flex-wrap:wrap; gap:9.6px; margin-top:16px; }
  button { min-height:44px; border:1px solid color-mix(in srgb,CanvasText 24%,Canvas); border-radius:8.8px; padding:8.8px 12.8px; background:Canvas; color:CanvasText; font:inherit; cursor:pointer; }
  .danger { color:#b42318; }
  .pager { display:flex; justify-content:center; gap:16px; padding:24px; }
  .empty { margin:48px 0; text-align:center; color:GrayText; }
  @media(max-width:576px) { header { align-items:flex-start; flex-direction:column; } }
`;
