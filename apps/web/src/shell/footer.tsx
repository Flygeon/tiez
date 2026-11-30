import { useLocation } from "preact-iso";
import { AtSign, Code2, Globe, Link2, Mail, MessageSquare, Rss, Send, type LucideIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@flygeon/design-system";
import { usePublicConfig } from "@/features/search/queries";
import {
  parseFooterColumns,
  parseFooterSocial,
  type FooterIconName,
} from "@/lib/footer";

/** 站点页脚内容与显示范围全部来自后台设置；只有一栏时铺整行 */

/** 图标只用 lucide 的语义近似项：lucide 已移除品牌图标 */
const ICONS: Record<FooterIconName, LucideIcon> = {
  github: Code2,
  twitter: AtSign,
  mail: Mail,
  rss: Rss,
  link: Link2,
  globe: Globe,
  message: MessageSquare,
  telegram: Send,
};

/** 外链一律新开标签并断掉权重传递；站内路径走客户端路由。 */
function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

export function Footer() {
  const { data: config } = usePublicConfig();
  const { path } = useLocation();

  if (!config) return null;
  const scope = config.footerScope ?? "all";
  if (scope === "off") return null;
  if (scope === "home" && path !== "/") return null;

  const columns = parseFooterColumns(config.footerColumns);
  const social = parseFooterSocial(config.footerSocial);
  const html = config.footerHtml ?? "";
  const copyrightName = config.footerCopyright?.trim() || config.siteTitle;
  const description = config.siteDescription;
  const year = new Date().getFullYear();

  // 什么都没配就不渲染空壳：一条分隔线加一句版权声明，对没人配置的站点只是噪音。
  const hasColumns = columns.length > 0;
  const hasSocial = social.length > 0;
  if (!hasColumns && !hasSocial && !html) return null;

  return (
    <footer className="mt-10 border-t border-border bg-surface-muted px-4 py-8 text-sm text-muted-foreground md:px-6">
      <div className="mx-auto w-full max-w-5xl">
        <div className="flex flex-col gap-8 md:flex-row md:justify-between">
          {description ? (
            <div className="max-w-xs space-y-1">
              <div className="flex items-center gap-2">
                {config.logoUrl ? (
                  <img
                    src={config.logoUrl}
                    alt=""
                    aria-hidden
                    className="size-5 shrink-0 rounded-sm object-contain"
                  />
                ) : null}
                <p className="font-semibold text-foreground">{config.siteTitle}</p>
              </div>
              <p className="text-xs leading-relaxed">{description}</p>
            </div>
          ) : null}

          {hasColumns ? (
            <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
              {columns.map((column) => (
                <div key={column.title} className="space-y-2">
                  <p className="text-xs font-semibold text-foreground">
                    {column.title}
                  </p>
                  <ul className="space-y-1.5">
                    {column.links.map((link) => (
                      <li key={column.title + link.label + link.href}>
                        <a
                          href={link.href}
                          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                          {...(isExternal(link.href)
                            ? { target: "_blank", rel: "nofollow ugc noopener noreferrer" }
                            : {})}
                        >
                          {link.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}

          {hasSocial ? (
            <div className="flex flex-wrap items-start gap-2">
              {social.map((item) => {
                const Icon = ICONS[item.icon] ?? Link2;
                return (
                  <Tooltip key={item.icon + item.href}>
                    <TooltipTrigger asChild>
                      <a
                        href={item.href}
                        aria-label={item.label}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
                        {...(isExternal(item.href)
                          ? { target: "_blank", rel: "nofollow ugc noopener noreferrer" }
                          : {})}
                      >
                        <Icon size={16} />
                      </a>
                    </TooltipTrigger>
                    <TooltipContent>{item.label}</TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-border pt-4 text-xs md:flex-row md:items-center md:justify-between">
          <p>
            © {year} {copyrightName}
          </p>
          {html ? (
            /* footerHtml 已由服务端 sanitize-html 清洗，这里直接插入，不再重复清洗 */
            <div
              className="flex flex-col gap-1 md:items-end"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : null}
        </div>
      </div>
    </footer>
  );
}
