'use client';

import { useId } from 'react';

interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const outerGradId = `zsy-outer-${uid}`;
  const innerGradId = `zsy-inner-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 144 63"
      fill="none"
      role="img"
      aria-label="智算盈 Zhisuanying"
      className={className}
    >
      <defs>
        <linearGradient id={outerGradId} x1="92" y1="10" x2="112" y2="61" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3478e5" />
          <stop offset="52%" stopColor="#4ca3ff" />
          <stop offset="100%" stopColor="#62c5ff" />
        </linearGradient>
        <linearGradient id={innerGradId} x1="69" y1="24" x2="104" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2864c9" />
          <stop offset="55%" stopColor="#4295ff" />
          <stop offset="100%" stopColor="#62c5ff" />
        </linearGradient>
      </defs>

      {/* 外层渐变光环 */}
      <path
        d="M 89.5 16.5 L 102.5 9.5 C 122 12 135 23.5 134 37.5 C 133 51.5 117.5 62 96 61.5 C 86 61.2 78.5 57.5 73 51.5 C 81.5 56.5 91.5 58.5 101.5 57 C 117.5 54.8 127 44.5 126.5 33.5 C 126 23.5 114 17 98 16.5 Z"
        fill={`url(#${outerGradId})`}
      />

      {/* 内层悬浮小弧 */}
      <path
        d="M 74 29 C 80.5 22.5 91.5 20.2 104.5 22.5 L 101.5 25.2 C 91.2 23.2 82 25.1 74 29 Z"
        fill={`url(#${innerGradId})`}
      />

      {/* 中文主标：智算盈 */}
      <text
        x="18.5"
        y="27"
        transform="skewX(-9)"
        fill="#ffffff"
        stroke="#122a4d"
        strokeWidth="1.2"
        strokeLinejoin="round"
        paintOrder="stroke"
        fontSize="23"
        fontWeight="700"
        letterSpacing="2.2"
        fontFamily='"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif'
      >
        智算盈
      </text>

      {/* 英文副标：Zhisuanying */}
      <text
        x="18.5"
        y="47.5"
        transform="skewX(-9)"
        fill="#ffffff"
        stroke="#122a4d"
        strokeWidth="1.1"
        strokeLinejoin="round"
        paintOrder="stroke"
        fontSize="17.5"
        fontWeight="700"
        letterSpacing="-0.2"
        fontFamily='"Inter", "SF Pro Display", "Segoe UI", "Helvetica Neue", Arial, sans-serif'
      >
        Zhisuanying
      </text>
    </svg>
  );
}
