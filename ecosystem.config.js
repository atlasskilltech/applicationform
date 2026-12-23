// PM2 process file: `pm2 start ecosystem.config.js`
// cwd is pinned to this folder so .env, views and uploads always resolve.
module.exports = {
  apps: [
    {
      name: 'applicationform',
      script: 'server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      env: { NODE_ENV: 'production' },
      max_restarts: 10,
      restart_delay: 3000,
    },
  ],
};
