import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { benchData } from './bench/serve';

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

// The stream pages call MobilityAPI same-origin: the dev and preview servers proxy
// those paths to it (http://localhost:8088 by default, MFAPI_ORIGIN otherwise), so
// the Server-Sent Events stream is not a cross-origin request.
const origin = process.env.MFAPI_ORIGIN ?? 'http://localhost:8088';
const proxy = {
	'/collections': { target: origin, changeOrigin: true },
	'/health': { target: origin, changeOrigin: true },
};

export default defineConfig({
	plugins: [benchData()],
	build: {
		rollupOptions: {
			input: {
				files: page('files/index.html'),
				mvt: page('mvt/index.html'),
				shapes: page('shapes/index.html'),
				live: page('live/index.html'),
				stream: page('stream/map/index.html'),
				fleet: page('stream/map/fleet.html'),
				bench: page('bench/trips.html'),
				period: page('bench/period.html'),
				tiles: page('bench/tiles.html'),
			},
		},
	},
	server: { proxy },
	preview: { proxy },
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
