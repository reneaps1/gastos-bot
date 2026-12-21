const assert = require('node:assert/strict')
const axios = require('axios')
const { sendTelegramMessage } = require('../src/telegram')

async function simulate(error, expected) {
  let calls = 0
  axios.post = async () => {
    if (++calls === 1) throw error
    return { data: { ok: true } }
  }
  const result = await sendTelegramMessage('test', 'QA')
  assert.equal(calls, expected)
  assert.equal(result.ok, expected === 2)
}

async function main() {
  process.env.TELEGRAM_BOT_TOKEN = 'local-test'
  await simulate({ response: { status:429, data:{ parameters:{ retry_after:1 } } } }, 2)
  await simulate({ code:'EAI_AGAIN' }, 2)
  await simulate({ code:'ECONNABORTED', message:'timeout' }, 1)
  await simulate({ response: { status:403, data:{ description:'Forbidden' } } }, 1)
  console.log('Telegram: reintentos acotados y sin repetir entregas inciertas OK')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
