import axios from 'axios';

const proxyUrl = "https://script.google.com/macros/s/AKfycbwm8i538QkNUqYRiwyhCMOHTuT79MTVXpDAIJnOYg-msHe42xC-i89csHGtcYnM-On8UQ/exec";
const INMIT_COMPANY_ID = "-M7q3CM0PAKAdJnHqyPe:inline-live-1";
const branchId = "-NMxqI9HUfOxQ2qjb0iZ"; // 元化店

async function run() {
  const url = `${proxyUrl}?companyId=${encodeURIComponent(INMIT_COMPANY_ID)}&branchId=${branchId}`;
  console.log("Fetching proxy URL:", url);
  try {
    const response = await axios.get(url, { timeout: 15000 });
    console.log("Status:", response.status);
    console.log("Data:", JSON.stringify(response.data).substring(0, 1000));
  } catch (err) {
    console.error("Error:", err.message);
    if (err.response) {
      console.error("Response data:", err.response.data);
    }
  }
}

run();
