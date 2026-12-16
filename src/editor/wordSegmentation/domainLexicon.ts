/**
 * Curated Modern Chinese + Tech/AI/Editor Domain Lexicon & Prefix Trie.
 *
 * Complements the browser's built-in ICU `cjdict` (~200K general Chinese words
 * via `Intl.Segmenter`), filling modern high-frequency terms and technical
 * compounds that older ICU dictionaries fragment into single characters
 * (e.g., `下|划|线` -> `下划线`, `大|模型` -> `大模型`, `点|击` -> `点击`).
 */

export interface TrieNode {
  children: Map<string, TrieNode>;
  /** Non-null when this node terminates a lexicon entry (log-weight boost). */
  weight: number | null;
}

export function createTrieNode(): TrieNode {
  return { children: new Map(), weight: null };
}

export function insertTrieWord(root: TrieNode, word: string, weight: number): void {
  if (word.length < 2) return;
  let node = root;
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    let next = node.children.get(ch);
    if (!next) {
      next = createTrieNode();
      node.children.set(ch, next);
    }
    node = next;
  }
  if (node.weight === null || weight > node.weight) {
    node.weight = weight;
  }
}

/**
 * Genuine CJK-Latin hybrid nouns that users expect to select as a single unit
 * (e.g., `B站`, `C端`, `U盘`, `T恤`), unlike general mixed boundaries such as
 * `视频A的标签` or `用TTFT` which must strictly split at the script seam.
 */
export const HYBRID_CJK_LATIN_TERMS: readonly string[] = [
  'B站',
  'C站',
  'A站',
  'B端',
  'C端',
  'G端',
  'T恤',
  'U盘',
  'A股',
  'B股',
  'H股',
  'X光',
  'K歌',
  'Q版',
  'AA制',
  'UP主',
];

/**
 * High-frequency single-character Chinese function words / particles.
 * Giving these slightly stronger unigram scores prevents Viterbi DP from
 * greedily absorbing particles into adjacent words on ambiguous spans.
 */
export const CJK_FUNCTION_CHARS = new Set<string>([
  '的', '了', '在', '是', '和', '与', '对', '把', '被', '将',
  '中', '上', '下', '里', '为', '也', '都', '就', '而', '或',
  '但', '不', '这', '那', '你', '我', '他', '她', '它', '其',
  '用', '从', '到', '给', '让', '向', '按', '以', '及', '并',
  '可', '能', '会', '要', '想', '去', '来', '做', '看', '说',
  '个', '种', '条', '页', '行', '段', '块', '次', '项', '处',
  '很', '更', '最', '太', '再', '还', '只', '才', '刚', '已',
]);

/**
 * Curated modern Chinese + Software Engineering + AI/LLM + Knowledge Base +
 * Markdown/Editor vocabulary that ICU `Intl.Segmenter` frequently over-splits.
 */
const DOMAIN_WORDS_RAW = `
点击 双击 单击 右键 左键 拖拽 拖动 挪动 粘贴 复制 剪切 撤销 重做 回退 刷新 重载 聚焦 失焦
高亮 标注 批注 备注 评论 书签 大纲 目录 索引 归档 置顶 收藏 转发 分享 导出 导入 备份 恢复
下划线 删除线 行内 代码块 引用块 标题 正文 段落 列表 表格 公式 图表 链接 图片 附件 封面
快捷键 侧边栏 工具栏 菜单栏 状态栏 导航栏 标题栏 输入框 搜索框 下拉框 复选框 单选框 滚动条
弹窗 浮窗 抽屉 面板 卡片 徽章 按钮 开关 滑块 图标 字体 字号 字重 行高 边距 留白 间距 圆角
阴影 渐变 动画 过渡 帧率 闪动 抖动 错位 溢出 截断 重叠 对齐 居中 缩进 换行符 空白行 首行 尾行
工作区 文件夹 文件名 路径 重命名 格式化 预览 源码 纯文本 富文本 幻灯片 演讲 演示 视图 模式
主题 配色 深色 浅色 暗黑 护眼 排版 渲染 加载 响应 交互 体验 偏好 设置 配置 选项 参数 属性
手机端 移动端 桌面端 网页端 客户端 服务端 前后端 跨平台 自适应 响应式 国际化 无障碍 轻量级
本地 云端 离线 在线 断网 联网 同步 增量 实时 持久化 序列化 反序列化 快照 版本号 时间戳 占位符
知识库 笔记 双链 反向链接 双向链接 全文搜索 精准 分词 选区 光标 词元 上下文 提示词
大模型 多模态 智能体 工作流 注意力 自注意力 分页注意力 多头注意力 多查询注意力
预训练 微调 推理 量化 剪枝 蒸馏 对齐 幻觉 采样 召回 重排 检索 增强 生成 嵌入 向量
显存 内存 算力 显卡 吞吐 吞吐量 命中率 延迟 端到端 全链路 首字 压测 评测 基准 指标
虚拟内存 分页 页表 页框 堆栈 指针 引用 闭包 协程 线程 进程 多线程 多进程 并发 并行 异步 同步
阻塞 非阻塞 死锁 活锁 互斥锁 读写锁 自旋锁 乐观锁 悲观锁 回调 防抖 节流 泛型 多态 封装 继承
抽象 解耦 重构 依赖 注入 单测 集成测试 单元测试 覆盖率 通过率 成功率 失败率 错误率 崩溃率
微服务 云原生 容器化 虚拟化 分布式 高并发 高可用 高性能 低延迟 一致性 可扩展 可维护 鲁棒性
网关 反向代理 负载均衡 限流 熔断 降级 重试 幂等 排空 背压 停机 冷启动 热更新 热重载 灰度 回源
数据库 缓存 缓存命中 消息队列 集群 节点 分片 副本 主从 哨兵 事务 隔离 锁表 慢查询
鉴权 认证 授权 登录 注册 注销 权限 账号 密码 令牌 密钥 加密 解密 哈希 签名 验签 证书 脱敏 审计
跨域 同源 沙箱 漏洞 越权 防护 协议 握手 长连接 短连接 心跳 超时 断连 重连 带宽 流量 功耗
构建 打包 编译 解释 词法 语法 语义 动态规划 贪心 回溯 二分 排序 链表 队列 二叉树 红黑树 前缀树
正则表达式 字符串 字节 编码 解码 开源 自托管 仓库 分支 提交 合并 冲突 拉取 推送 发布 上线 发版
运维 监控 日志 链路 告警 排障 调优 复盘 迭代 落地 提效 兜底 闭环 痛点 场景 方案 架构 底座 中台
选型 调研 评审 排期 里程碑 预案 止损 演练 工单 需求 缺陷 用例 看板 大盘 漏斗 留存 转化 曝光
拉新 促活 变现 商业化 产品化 工程化 规范化 标准化 自动化 智能化 数字化 平台化 组件化 模块化 插件化
训练集 测试集 验证集 过拟合 欠拟合 梯度 反向传播 损失函数 激活函数 归一化 标准化 正则化 交叉熵
点积 矩阵 张量 卷积 池化 残差 编码器 解码器 自回归 扩散 强化学习
开源项目 压缩包 临时地址 直传 流量转发 私有化 部署方式 环境变量 配置文件
干货 踩坑 避坑 入门 进阶 实战 原理 底层 核心 指南 手册 教程 清单 模板 案例 示例 反馈 建议
点赞 订阅 粉丝 博主 弹幕 评论区 公众号 朋友圈 小程序 网盘 云盘 飞书 钉钉 企微 微信 幕布
硅基流动 深度求索 通义千问 智谱 豆包 红烧肉 糖醋排骨 五花肉 家常菜
`;

let cachedDomainTrie: TrieNode | null = null;
let cachedMaxDomainWordLen = 0;

export function getDomainLexiconTrie(): { root: TrieNode; maxLen: number } {
  if (cachedDomainTrie) {
    return { root: cachedDomainTrie, maxLen: cachedMaxDomainWordLen };
  }

  const root = createTrieNode();
  let maxLen = 2;

  const words = DOMAIN_WORDS_RAW.split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (w.length < 2) continue;
    // Calibrated log-probability weight: favors curated domain compounds over
    // ICU single-char splits without overriding valid longer phrases blindly.
    const weight = -1.35 - 0.22 * w.length;
    insertTrieWord(root, w, weight);
    if (w.length > maxLen) maxLen = w.length;
  }

  cachedDomainTrie = root;
  cachedMaxDomainWordLen = maxLen;
  return { root, maxLen };
}
