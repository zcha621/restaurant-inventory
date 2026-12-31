const paths = {
 home:'M3 10 12 3l9 7v9a2 2 0 0 1-2 2h-5v-7h-4v7H5a2 2 0 0 1-2-2Z',
 sale:'M4 21h16V3l-3 2-3-2-2 2-3-2-3 2-2-2z M9 8l3 3 3-3m-6 4h6m-6 3h6m-3-4v7',
 purchase:'M2 3h3l3 13h11l3-10H6M10 20a1 1 0 1 0 0 .1m9-.1a1 1 0 1 0 0 .1M11 11h6m-3-3v6',
 stock:'M3 21V8l9-5 9 5v13H3Zm4 0V11h10v10M7 14h10M7 17h10',
 item:'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
 dish:'M2 18h20M4 18a8 8 0 0 1 16 0M12 10V7m-2 0h4M6 21h12M7 6 6 4m11 2 1-2',
 supplier:'M2 5h12v12H8m-4 0H2V5m12 4h4l4 5v3h-2m-4 0h-2M8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0m12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 ledger:'M5 3h15v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 14h17M8 8h7m-7 4h5',
 report:'M3 3v18h18M8 16v-5m5 5V5m5 11V8',
 backup:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 6v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
 count:'M9 5H5v16h14V5h-4M9 3h6v4H9zm0 11 2 2 5-5',
 waste:'M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15m-9 5v6m4-6v6',
 calendar:'M3 5h18v16H3zm0 5h18M8 3v4m8-4v4M8 14h1m5 0h1m-7 3h1',
 local:'M3 4h18v13H3zm5 17h8m-4-4v4m-3-11 2 2 4-4',
 menu:'M3 5h18M3 12h18M3 19h18',
 panel:'M3 4h18v16H3zm6 0v16',
 right:'M9 5l7 7-7 7', arrow:'M4 12h16m-6-6 6 6-6 6',
 up:'M6 18 18 6M7 6h11v11', plus:'M12 4v16M4 12h16', close:'M5 5l14 14M5 19 19 5',
 down:'M5 9l7 7 7-7',
 export:'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 alert:'M10 4q2-3 4 0l8 15q0 2-2 2H4q-2 0-2-2zm2 5v5m0 3v.2',
 wallet:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v13q0 2 2 2h15V8m1 5h-6v4h6Z',
 coin:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 8l3 3 3-3m-6 4h6m-6 3h6m-3-4v6',
 demo:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M10 8l6 4-6 4Z',
 edit:'m4 16 13-13 4 4-13 13-5 1zM14 6l4 4',
 check:'M4 12l5 5L20 6'
}
export function icon(name, size = 19) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}
