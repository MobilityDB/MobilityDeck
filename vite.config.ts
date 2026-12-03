import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
	build: {
		rollupOptions: {
			input: { files: page('files/index.html') },
		},
	},
	// meos.js ships its own wasm, resolved at runtime; one copy of the deck.gl
	// and luma.gl stack serves every page.
	optimizeDeps: {
		exclude: ['meos.js'],
	},
	resolve: {
		dedupe: [
			'@deck.gl/core',
			'@deck.gl/geo-layers',
			'@deck.gl/layers',
			'@deck.gl/mapbox',
			'@luma.gl/core',
			'@luma.gl/engine',
			'@luma.gl/shadertools',
			'@luma.gl/webgl',
			'@math.gl/core',
			'@math.gl/web-mercator',
		],
	},
});
