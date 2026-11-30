const path = require('node:path');
const { defineConfig, loadEnv } = require('vite');

module.exports = defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '..'));
  const target = env.API_URL || 'http://127.0.0.1:3000';
  return {
    root: __dirname,
    server: { proxy: { '/api': target, '/uploads': target } },
    build: {
      rollupOptions: {
        input: {
          website: path.resolve(__dirname, 'index.html'),
          admin: path.resolve(__dirname, 'admin/index.html'),
        },
      },
    },
  };
});
