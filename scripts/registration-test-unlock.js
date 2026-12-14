module.exports = async page => {
  await page.fill('#appPin','123456');
  if (await page.isVisible('#confirmPin')) await page.fill('#confirmPin','123456');
  await page.click('#unlockButton');
  await page.waitForSelector('#workspace');
};
