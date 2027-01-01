import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import { models } from './tools/models.mjs'

const site = 'https://tetra-mix.github.io'
const base = '/ambit-character-engine'
const repository = 'https://github.com/tetra-mix/ambit-character-engine'

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  integrations: [
    models(),
    starlight({
      title: 'Ambit',
      description: 'アプリの状態を伝えるだけで動く、3D キャラクターのエンジン',
      logo: { src: './src/ambit.svg', alt: '' },
      locales: { root: { label: '日本語', lang: 'ja' } },
      social: [{ icon: 'github', label: 'GitHub', href: repository }],
      editLink: { baseUrl: `${repository}/edit/main/site/` },
      customCss: ['./src/styles/theme.css'],
      components: { Hero: './src/components/Hero.astro' },
      head: [{ tag: 'meta', attrs: { property: 'og:image', content: `${site}${base}/og.png` } }],
      sidebar: [
        { label: 'はじめに', items: ['start', 'how-it-works'] },
        {
          label: 'ガイド',
          items: [
            'guides/activities', 'guides/motions', 'guides/expressions', 'guides/appearance', 'guides/accessories',
            'guides/interactions', 'guides/behaviors', 'guides/profile', 'guides/lifecycle',
          ],
        },
        { label: 'アプリに組み込む', items: ['integrate/react', 'integrate/web-component', 'integrate/session', 'integrate/native'] },
        { label: 'キャラクターを作る', items: ['models/package', 'models/create', 'models/parts'] },
        {
          label: 'リファレンス',
          items: ['reference/character', 'reference/motions', 'reference/config', 'reference/errors', 'reference/validate'],
        },
      ],
    }),
  ],
  vite: {
    // Its two .wasm files are found next to the module, which a prebundled copy would not have.
    optimizeDeps: { exclude: ['ambit-character'] },
    server: { fs: { allow: ['.', '../runtime/dist'] } },
  },
})
