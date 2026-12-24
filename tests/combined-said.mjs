// Before the start, 「戻って直す」 takes the place of the stop button, and says so in its own words.
export const said = (now, text) => now.includes(text) || text === '中止しました' && now.includes('操作設定に戻りました');
