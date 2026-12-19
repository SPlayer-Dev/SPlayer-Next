<template>
  <defs>
    <!-- Coldplay · Parachutes -->
    <radialGradient id="sp-globe" cx=".53" cy=".56" r=".59">
      <stop stop-color="#ef9e28" />
      <stop offset=".74" stop-color="#ee9412" />
      <stop offset=".9" stop-color="#c9670b" />
      <stop offset="1" stop-color="#572309" />
    </radialGradient>
    <linearGradient id="sp-amber" x2=".6" y2="1">
      <stop stop-color="#4b1203" />
      <stop offset=".48" stop-color="#e1920e" />
      <stop offset=".65" stop-color="#812506" />
      <stop offset="1" stop-color="#ffcb52" />
    </linearGradient>
    <filter id="sp-atlas" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".036 .05" numOctaves="4" seed="8" />
      <feColorMatrix values="0 0 0 0 .46  0 0 0 0 .07  0 0 0 0 0  1.8 1.2 0 0 -1.28" />
      <feComposite in2="SourceGraphic" operator="in" />
    </filter>
    <symbol id="sp-yellow" viewBox="0 0 340 340">
      <path fill="#010101" d="M0 0H340V340H0Z" />
      <text
        x="171"
        y="52"
        fill="#ddd5d0"
        font-family="Georgia, serif"
        font-size="17"
        text-anchor="middle"
        textLength="200"
        lengthAdjust="spacingAndGlyphs"
      >
        COLDPLAY · PARACHUTES
      </text>
      <path d="M215 96C295 153 240 264 160 258" stroke="#702614" fill="none" stroke-width="2" />
      <ellipse cx="170" cy="171" rx="81" ry="83" fill="url(#sp-globe)" />
      <ellipse cx="170" cy="171" rx="81" ry="83" fill="url(#sp-amber)" opacity=".5" />
      <ellipse cx="170" cy="171" rx="81" ry="83" filter="url(#sp-atlas)" />
      <path d="M94 138 245 205" stroke="#4f1004" stroke-width="2.6" />
      <path d="M170 275v7m-5 2h10" stroke="#44120c" stroke-width="3" />
    </symbol>

    <!-- Ed Sheeran · ÷ -->
    <radialGradient id="sp-blue">
      <stop stop-color="#9cdef3" />
      <stop offset="1" stop-color="#39afe1" />
    </radialGradient>
    <symbol id="sp-divide" viewBox="0 0 100 100">
      <path fill="url(#sp-blue)" d="M0 0H100V100H0Z" />
      <g v-for="i in 10" :key="i" :transform="`rotate(${i * 36} 50 50)`">
        <path
          fill="#0475b9"
          opacity=".6"
          d="M29-9 43 25 38 8 41 11 36-10ZM49-10 52 19 54 1 55 6 56-10Z"
        />
        <path
          fill="#8ddaf2"
          opacity=".62"
          d="M18-14 45 31 35 7 38 11 32-14ZM41 0 47 17 45 2 48 9 45-6Z"
        />
      </g>
      <g fill="#060c14">
        <path d="M49 13Q61 12 62.5 26C62 42 37 42 37.6 25Q38 15 49 13" />
        <path d="M15 44 19 43 81 42 86.6 45 85 55 82 58 16 57 14.7 54Z" />
        <path d="M45 63C67 57 68 88 50 88C34 88 35 66 45 63" />
      </g>
      <path
        fill="none"
        stroke="#d3e5e9"
        stroke-width="1.1"
        d="m33 48 1 4q6-4-1-4m8 0-1 4m5-4v4l4-4m4 0-1 4m5-4-1 4q6-1 1-4m10 0h-4l-1 4h4m-4-2h4"
      />
    </symbol>

    <!-- Tame Impala · Currents -->
    <linearGradient id="sp-wake" x2="0" y2="1">
      <stop stop-color="#251331" />
      <stop offset=".6" stop-color="#82618c" />
      <stop offset="1" stop-color="#c8a6cb" />
    </linearGradient>
    <radialGradient id="sp-chrome" cx=".27" cy=".29" r=".74">
      <stop stop-color="white" />
      <stop offset=".2" stop-color="#e6e4f0" />
      <stop offset=".52" stop-color="#88868a" />
      <stop offset="1" stop-color="#111" />
    </radialGradient>
    <pattern
      id="sp-stream"
      width="4"
      height="4"
      patternTransform="rotate(-40)"
      patternUnits="userSpaceOnUse"
    >
      <path stroke="#151122" stroke-width="2" d="M1 0V4" />
    </pattern>
    <symbol id="sp-currents" viewBox="0 0 100 100">
      <path fill="url(#sp-wake)" d="M0 0H100V100H0Z" />
      <path fill="url(#sp-stream)" d="M0 0H100V100H0Z" />
      <path
        v-for="i in 8"
        :key="i"
        :transform="`translate(${i * 9 - 7} 0)`"
        stroke="#251631"
        stroke-width="3"
        fill="none"
        d="M0 53Q13 67 6 68T15 77Q35 91 20 87T40 107"
      />
      <path fill="#ee293f" d="M0 0 51 57 61 71Q82 80 68 82L76 88Q92 81 64 71L71 74 67 64 1 0Z" />
      <path fill="#ffa127" d="M76 85Q87 91 75 92T91 103Q72 94 82 94T76 85" />
      <ellipse
        cx="54"
        cy="65"
        rx="12.5"
        ry="11"
        fill="url(#sp-chrome)"
        transform="rotate(23 54 65)"
      />
      <circle cx="55" cy="59" r="1.6" fill="white" />
      <path stroke="#eccd7b" stroke-width="1.6" d="M4 3H24M80 3H96" />
    </symbol>
  </defs>
</template>
