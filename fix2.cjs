const fs = require('fs');
let c = fs.readFileSync('index.js', 'utf8');

// Fix nested backticks by escaping them
c = c.replace(/return `\$\{index \+ 1\}\. ⬜ `\$\{item\.content\}`\$\{dateBadge\}`;/g, 'return `${index + 1}. ⬜ \\`${item.content}\\`${dateBadge}`;');
c = c.replace(/timeRangeStr = `整天 \(`\$\{startDay\}`\)`/g, 'timeRangeStr = `整天 (\\`${startDay}\\`)`');
c = c.replace(/timeRangeStr = `跨日全天 \(`\$\{startDay\}` ~ `\$\{endDay\}`\)`/g, 'timeRangeStr = `跨日全天 (\\`${startDay}\\` ~ \\`${endDay}\\`)`');
c = c.replace(/`\[\$\{res\.source\}\] `/g, '\\`[${res.source}] \\`');

// Fix `nn` to `\n\n` and `n` to `\n` selectively
// Since my bad script replaced `\n` to `n` inside some strings, let's just do an exact match replace for those strings.

c = c.replace(/nn🎉 \*\*目前已無任何未完成的待辦任務！\*\* ✨/g, '\\n\\n🎉 **目前已無任何未完成的待辦任務！** ✨');
c = c.replace(/\}\)\.join\('n'\);/g, "}).join('\\n');");
c = c.replace(/nn📝 \*\*當前未完成清單\*\*：n\$\{listText\}/g, '\\n\\n📝 **當前未完成清單**：\\n${listText}');
c = c.replace(/nn📋 \*\*未來待辦清單\*\*：n\$\{listText\}/g, '\\n\\n📋 **未來待辦清單**：\\n${listText}');
c = c.replace(/nn✅ \*\*已完成清單\*\*：n\$\{listText\}/g, '\\n\\n✅ **已完成清單**：\\n${listText}');

fs.writeFileSync('index.js', c);
