import { platformEdition } from "./edition";

export function IcpFooter() {
  if (platformEdition.lite) return null;

  return (
    <footer className="platform-icp-footer" lang="zh-CN">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
        津ICP备2025030544号-2
      </a>
    </footer>
  );
}
