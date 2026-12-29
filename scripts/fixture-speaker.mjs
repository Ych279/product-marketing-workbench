// Fictional hardware shared by isolated rendering tests only.
export function speakerArt(box='0 0 422 645') {
  const art = (box,body) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+box+'">'+body+'</svg>';
  const speaker = `<defs>
    <linearGradient id="shell" x2=".88" y2=".4"><stop stop-color="#48474a"/><stop offset=".08" stop-color="#202126"/><stop offset="1" stop-color="#111115"/></linearGradient>
    <linearGradient id="side" x2=".84" y2="1"><stop stop-color="#292930"/><stop offset=".6" stop-color="#101014"/><stop offset="1" stop-color="#08080a"/></linearGradient>
    <radialGradient id="cone"><stop stop-color="#20232a"/><stop offset=".66" stop-color="#55555a"/><stop offset=".87" stop-color="#141419"/><stop offset=".96" stop-color="#39393f"/><stop offset="1" stop-color="#151419"/></radialGradient>
    <pattern id="holes" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="2.65" fill="#030406"/></pattern>
  </defs>
  <g transform="translate(26,50)">
    <path d="M12 11L115 -26Q120 -28 139 -27L360 -10L265 37Z" fill="#4f4f53"/>
    <path d="M235 32L355 -10Q367 -11 367 10V466Q366 483 354 493L248 564Z" fill="url(#side)"/>
    <g transform="matrix(.92 .1 0 1 0 0)">
      <rect x="6" width="285" height="542" rx="22" fill="url(#shell)" stroke="#44454a" stroke-width="2"/>
      <rect x="20" y="15" width="256" height="512" rx="14" fill="#232328" stroke="#08090a" stroke-width="4"/>
      <rect x="41" y="49" width="215" height="137" rx="24" fill="#101015" stroke="#3a3b42" stroke-width="6"/>
      <path d="M57 66H240L176 142H118Z" fill="#393a41"/>
      <circle cx="148" cy="118" r="37" fill="url(#cone)"/>
      <circle cx="148" cy="346" r="124" fill="url(#cone)"/>
      <circle cx="148" cy="346" r="41" fill="url(#shell)"/>
      <rect x="20" y="15" width="256" height="512" rx="14" fill="url(#holes)" opacity=".86"/>
      <path d="M129 474L155 474L166 494L140 494Z" fill="#eb7132"/><path d="M139 478L148 490L152 478" stroke="white" stroke-width="3" fill="none"/>
    </g>
    <g transform="matrix(.82 -.45 0 1 286 62)">
      <rect x="9" y="98" width="76" height="154" rx="20" fill="#000" stroke="#45454a" stroke-width="3"/>
      <rect x="29" y="112" width="35" height="126" rx="11" fill="url(#shell)" stroke="#36373d" stroke-width="3"/>
    </g>
  </g>`;
  return art(box,speaker);
}
