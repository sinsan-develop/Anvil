'use strict';
const electron=require('electron');const {registerLocalScheme,createShell}=require('./shell.cjs');const {start}=require('./installer-startup.cjs');
if(process.argv.some(v=>/^--(?:remote-debugging|inspect|ignore-certificate|disable-web-security|no-sandbox)/.test(v)))throw Error('DESKTOP_UNSAFE_ARGUMENT');
registerLocalScheme(electron);
start({app:electron.app,argv:process.argv,execPath:process.execPath,spawn:require('node:child_process').spawn,open:async()=>{await electron.app.whenReady();return createShell(electron);}}).catch(()=>{console.error('DESKTOP_START_FAILED');electron.app.exit(1);});
