# 研图 ChemLens

面向计算化学、材料和催化研究的文献阅读工作台。支持 PDF 上传、AI 解读、图表定位、专题阅读、文献筛选、ACS 引用及 BibTeX / RIS 导出，亦可预览和导出公众号草稿。

此代码仓库从空文献库启动。上传的原文、图表、账号、模型凭据、公众号密钥和站点运行数据由使用者自行管理。

## 本地运行

需要 Node.js 20 或以上。

~~~bash
npm ci
npm run dev
~~~

打开 http://localhost:4173/。开发服务器用于本机调试，默认仅监听回环地址。配置模型或公众号时，通过服务端环境变量提供凭据。

## 校验与构建

~~~bash
npm run check
npm test
~~~

如需构建 Sites Worker，将 `.openai/hosting.example.json` 复制为 `.openai/hosting.json`，填写自己的项目 ID，再运行 `npm run build`。部署和浏览器扩展中的 `chemlens.example.test` 是示例域名。

[第三方组件说明](THIRD_PARTY_NOTICES.md)
