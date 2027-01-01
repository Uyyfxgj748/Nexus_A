const fs = require('fs');
const f = 'src/handler.js';
const s = fs.readFileSync(f, 'utf8');
const a = s.indexOf("case 'pinvideo': {");
const b = s.indexOf("case 'pin': case 'pinterest':", a);
if (a < 0 || b < 0) throw new Error('No encontré #pinvideo en handler.js');
fs.writeFileSync(f, s.slice(0, a) + `case 'pinvideo':
                await require('./pinvideo').cmdPinVideo(sockR, jid, [].concat(args || []).join(' ').trim()); break;
            ` + s.slice(b));
console.log('Listo');
