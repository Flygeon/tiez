import { Badge } from "@flygeon/design-system";
import { Sparkles } from "lucide-react";

/** 精华标识在主题列表与详情页共用同一套强调样式。 */
export function FeaturedBadge() {
  return (
    <Badge variant="primary" size="sm" dot>
      <Sparkles />
      精华
    </Badge>
  );
}
