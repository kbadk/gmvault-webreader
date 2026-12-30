import React from 'react';

// Courtesy of Material Design Icons: https://material.io/tools/icons/?style=baseline
const icon = (path) => (<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
	<path d={path} />
	<path d="M0 0h24v24H0z" fill="none" />
</svg>);

export const backIcon = icon('M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z');
export const prevIcon = icon('M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z');
export const nextIcon = icon('M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z');
