import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const session = { configured: true, password: false, loggedIn: false }
vi.mock('../src/lib/store', async (original) => ({ ...(await original<object>()), getCloudSession: () => session }))
const { LoginPage } = await import('../src/components/TokoApp')

const render = (password: boolean) => {
  session.password = password
  return renderToString(createElement(LoginPage))
}

describe('halaman Masuk pemilik', () => {
  it('kata sandi aktif: kolom sandi paling atas, link WA dilipat di bawahnya', () => {
    const html = render(true)
    expect(html).toContain('Ketik kata sandi')
    expect(html).not.toMatch(/pemilik/i)
    expect(html).toContain('type="password"')
    expect(html.indexOf('type="password"')).toBeLessThan(html.indexOf('type="url"'))
    expect(html).toMatch(/<details[^>]*class="login-alt"/)
    expect(html).toContain('Masuk dengan link dari WA')
  })

  it('tanpa kata sandi: hanya tempel link (tidak ada kolom sandi)', () => {
    const html = render(false)
    expect(html).toContain('tempel di sini')
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('<details')
    expect(html).toContain('type="url"')
  })
})
