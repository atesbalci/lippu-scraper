import puppeteer, { Browser, type Page } from 'puppeteer'
import dotenv from 'dotenv'
import { Telegraf } from 'telegraf'
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'

interface Item {
    id: string | null
    text: string
}

dotenv.config()

const PROFILE = `${process.env.HOME}/firefox-scraper-profile`;

const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN ?? '')
const cache: Item[] = []

async function sendMessage(text: string) {
    await bot.telegram.sendMessage(parseInt(process.env.TELEGRAM_CHAT_ID ?? ''), text)
}

function timeout(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isNewItem(item: Item) {
    const retVal = !cache.some(cachedItem => cachedItem.id === item.id)
    if (retVal) {
        cache.push(item)
    }
    if (cache.length > 100) {
        cache.shift()
    }
    return retVal
}

async function shutdown(signal: string, browser: Browser) {
    console.log(`Received ${signal}, shutting down...`)
    await browser.close()
    console.log('Browser disconnected on exit')
    process.exit(0)
}

function killStaleFirefox(): void {
  try {
    // -f matches against the full command line, which contains the profile path
    execFileSync('pkill', ['-9', '-f', `firefox.*${PROFILE}`]);
    console.log('Killed stale Firefox process(es)');
  } catch {
    // pkill exits with code 1 when nothing matched, which is the normal case
  }

  // A killed Firefox leaves lock files behind that can block the next start
  for (const f of ['lock', '.parentlock']) {
    rmSync(`${PROFILE}/${f}`, { force: true });
  }
}



async function main() {
    sendMessage('Bot started')
    killStaleFirefox();
    await new Promise((r) => setTimeout(r, 1000));
    const browser = await puppeteer.launch({
        browser: 'firefox',
        headless: true,
        userDataDir: PROFILE,
    });
    process.on('SIGINT', () => { shutdown('SIGINT', browser).catch(console.error); });
    process.on('SIGTERM', () => { shutdown('SIGTERM', browser).catch(console.error); });
    const pages = await browser.pages()
    const page: Page = pages.find((p) => p.url() === process.env.EVENT_URL) ?? (await browser.newPage())

    while (true) {
        try {
            await page.goto(process.env.EVENT_URL ?? '', { waitUntil: 'domcontentloaded', timeout: 60_000 })
            await page.waitForSelector('.listing-container')
            const items = await page.$eval('.listing-container', (el) =>
                Array.from(el.children).map((child) => ({
                    id: child.children[0]!.children[0]!.getAttribute('data-offerid'),
                    text: (child as HTMLElement).innerText.trim(),
                } as Item)),
            )
            let counter: number = 0
            for (const item of items) {
                if (isNewItem(item)) {
                    await sendMessage(item.text)
                    counter++
                }
            }
            console.log(`New items found: ${counter}`)
            await timeout(process.env.INTERVAL ? parseInt(process.env.INTERVAL) : 300000)
        } catch (error) {
            console.error(error)
        }
    }

    await browser.close()
    console.log('Browser disconnected on exit')
}

main().catch(console.error)