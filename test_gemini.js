import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
dotenv.config();

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const intentSchema = {
  type: 'array',
  description: '請解析使用者的意圖，若一句話包含多個指令（如：完成並新增、修改），請拆分為多個物件放入陣列中。',
  items: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['ADD', 'QUERY', 'COMPLETE', 'DELETE', 'EDIT', 'HELP', 'UNKNOWN'],
        description: '分析使用者的操作意圖。ADD 代表新增待辦；QUERY 代表查詢；COMPLETE 代表完成；DELETE 代表刪除；EDIT 代表修改現有待辦內容；HELP 為尋求指令指南；UNKNOWN 為無法判定。'
      },
      contents: {
        type: 'array',
        items: { type: 'string' },
        description: '待辦事項描述內容。若為 EDIT，第一個元素請放原始目標(或編號如"2")，第二個元素放修改後的新內容。若為多項新增/完成/刪除，可放多個字串。若 action 為 QUERY 或 HELP，可為空陣列。'
      },
      date: {
        type: 'string',
        description: '任務對應的目標執行日期，格式必須為 YYYY-MM-DD。若無則為空字串 ""。'
      }
    },
    required: ['action', 'contents', 'date']
  }
};

async function test() {
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const userRawText = '2完成 增加 ESG 21C 加入公里數總和';
  const taipeiCurrentTime = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });

  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: `請根據下方的系統時間基準值，解析使用者的輸入意圖。\n\n【時間基準】\nSYSTEM_CURRENT_TIME: ${taipeiCurrentTime}\n\n【使用者輸入文字】\n${userRawText}` }] }],
    generationConfig: {
      systemInstruction: '你是一個精準的中文待辦事項語意解析模組。你的職責是解構使用者的自然語言，轉換成標準的 JSON 格式。\n\n【重要指示】\n如果使用者在一句話中包含「多個不同的動作」（例如：「2完成 增加 ESG 21C 加入公里數總和」包含了「完成第2項」以及「新增一項 ESG 21C 加入公里數總和」），請務必將它們拆分成多個獨立的物件放入 JSON 陣列中！千萬不要把不同的操作混淆在同一個物件裡。\n請勿在 JSON 以外加上任何解釋字眼。',
      responseMimeType: 'application/json',
      responseSchema: intentSchema
    }
  });

  console.log(result.response.text());
}

test();
