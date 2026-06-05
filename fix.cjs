const fs = require('fs');
let c = fs.readFileSync('index.js', 'utf8');
c = c.replace(/`\$\{/g, '\\`${').replace(/\}`/g, '}\\`');
fs.writeFileSync('index.js', c);
