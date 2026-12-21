<template>
  <svg class="hero-art" viewBox="0 0 440 180" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="sheet" x1="0" y1="0" x2=".86" y2="1">
        <stop stop-color="#fff" />
        <stop offset="1" stop-color="#f3f8ff" />
      </linearGradient>
      <linearGradient id="folder" x1="0" y1="0" x2=".76" y2=".98">
        <stop stop-color="#91b9ff" />
        <stop offset="1" stop-color="#4168ed" />
      </linearGradient>
      <linearGradient id="sticker" x2=".3" y2="1">
        <stop stop-color="#5ae2cc" />
        <stop offset="1" stop-color="#13b6b1" />
      </linearGradient>
      <filter id="art-shadow" x="-50%" y="-50%" width="200%" height="220%">
        <feDropShadow dx="2" dy="8" stdDeviation="8" flood-color="#385fc2" flood-opacity=".22" />
      </filter>
    </defs>
    <g transform="rotate(-16 215 120)" stroke="#9cbaff" stroke-opacity=".62">
      <ellipse cx="226" cy="124" rx="208" ry="60" stroke-dasharray="5 6" />
      <ellipse cx="266" cy="126" rx="220" ry="78" stroke-opacity=".35" />
    </g>
    <path
      d="m79 66 3-11 4 10 10 4-10 3-4 11-3-11-11-3zM360 52l3-7 3 7 7 3-7 2-3 7-3-7-7-2z"
      fill="#fff"
    />
    <path d="M117 33v20m-10-10h20" stroke="#8cadfa" stroke-width="3" stroke-linecap="round" />
    <circle cx="325" cy="29" r="4" fill="#99baff" />
    <circle cx="60" cy="124" r="5" fill="#82b0ff" />
    <circle cx="384" cy="122" r="6" fill="#fff" />
    <g transform="translate(128 14) rotate(10 113 108)" filter="url(#art-shadow)">
      <rect x="42" y="36" width="157" height="120" rx="15" fill="#507bf1" />
      <rect x="31" y="37" width="157" height="120" rx="16" fill="url(#folder)" />
    </g>
    <g transform="translate(152 21) rotate(-10 78 87)" filter="url(#art-shadow)">
      <rect
        x="0"
        y="0"
        width="134"
        height="171"
        rx="14"
        fill="url(#sheet)"
        stroke="#fff"
        stroke-width="3"
      />
      <rect x="15" y="16" width="42" height="42" rx="12" fill="#dfeaff" />
      <circle cx="36" cy="31" r="8" fill="#759fff" />
      <path d="M22 50a14 11 0 0 1 28 0" fill="#759fff" />
      <path d="M70 27h42" stroke="#729bf5" stroke-width="7" stroke-linecap="round" />
      <path
        d="M70 43h29M18 76h94M18 91h72M18 106h88"
        stroke="#c9dafa"
        stroke-width="6"
        stroke-linecap="round"
      />
    </g>
    <path
      d="M103 120q-5-15 12-17l54-4q9-1 16 5l15 10q6 5 13 4l99-7q16-1 20 14l13 65H122z"
      fill="url(#folder)"
      stroke="#a1c6ff"
      stroke-width="2"
    />
    <path d="m112 131 195-12q16-1 19 11l10 52H122z" fill="#537af2" opacity=".32" />
    <g transform="translate(308 103)" filter="url(#art-shadow)">
      <circle r="33" fill="#fff" />
      <circle r="29" fill="url(#sticker)" />
      <path
        d="m-12 0 8 9 17-19"
        stroke="#fff"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="6"
      />
    </g>
  </svg>
</template>
