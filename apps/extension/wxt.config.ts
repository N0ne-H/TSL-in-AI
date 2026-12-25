import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'TSL-in-AI',
    description: '面向 AI 初学者的英文文献术语悬停精讲与术语校准翻译插件',
    permissions: [
      'storage',
      'activeTab',
      'tabs',
      'contextMenus',
      'webRequest',
      'declarativeNetRequestWithHostAccess',
    ],
    host_permissions: ['http://*/*', 'https://*/*', 'file://*/*'],
    declarative_net_request: {
      rule_resources: [
        {
          id: 'ollama_origin_fix',
          enabled: true,
          path: 'rules/ollama-origin.json',
        },
      ],
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
