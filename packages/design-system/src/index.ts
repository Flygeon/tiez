/**
 * Flygeon Design System (FDS)
 *
 * Single entry point for brand tokens, primitives, patterns and the editor shell.
 * Styles ship separately: import "@flygeon/design-system/styles.css".
 *
 * The component tree mirrors the docs taxonomy, so a section in the catalogue
 * maps to exactly one directory here:
 *   primitives/    form, action and selection atoms
 *   feedback/      transient and status surfaces (popovers, dialogs, toasts)
 *   data-display/  structured content (cards, tables, tabs, separators)
 *   patterns/      composed product surfaces (article card, app shell)
 *   editor/        the rich-text editor and its toolbar
 */

/* ---------- Utilities ---------- */
export { cn } from "./lib/utils";

/* ---------- Primitives ---------- */
export { Button, buttonVariants, type ButtonProps } from "./components/primitives/button";
export { Toggle, toggleVariants, type ToggleProps } from "./components/primitives/toggle";
export { Input } from "./components/primitives/input";
export { Textarea } from "./components/primitives/textarea";
export { Switch } from "./components/primitives/switch";
export { Badge, badgeVariants, type BadgeProps } from "./components/primitives/badge";
export { Checkbox, type CheckboxProps } from "./components/primitives/checkbox";
export { Slider, type SliderProps } from "./components/primitives/slider";
export {
  Segmented,
  SegmentedItem,
  type SegmentedItemProps,
  type SegmentedProps,
} from "./components/primitives/segmented";
export {
  Field,
  FieldError,
  FieldGroup,
  FieldHint,
  FieldLabel,
} from "./components/primitives/field";
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./components/primitives/select";
export {
  ToolbarGroup,
  ToolbarRoot,
  ToolbarSeparator,
} from "./components/primitives/toolbar";
export {
  Avatar,
  AvatarStack,
  avatarVariants,
  type AvatarProps,
  type AvatarStackProps,
} from "./components/primitives/avatar";
export {
  Reaction,
  ReactionGroup,
  reactionVariants,
  type ReactionProps,
  type ReactionGroupProps,
} from "./components/primitives/reaction";
export {
  Mention,
  MentionSuggestionItem,
  MentionSuggestionList,
  type MentionProps,
  type MentionSuggestionItemProps,
  type MentionSuggestionListProps,
} from "./components/primitives/mention";
export { WikiLink, type WikiLinkProps } from "./components/primitives/wiki-link";
export {
  InfiniteScroll,
  type InfiniteScrollProps,
} from "./components/primitives/infinite-scroll";

/* ---------- Feedback ---------- */
export { Banner, bannerVariants, type BannerProps } from "./components/feedback/banner";
export { Progress, type ProgressProps } from "./components/feedback/progress";
export { Spinner, type SpinnerProps } from "./components/feedback/spinner";
export { Skeleton, type SkeletonProps } from "./components/feedback/skeleton";
export { EmptyState, type EmptyStateProps } from "./components/feedback/empty";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "./components/feedback/dialog";
export { ConfirmDialog, type ConfirmDialogProps } from "./components/feedback/confirm";
export {
  ToastProvider,
  useToast,
  type ToastContextValue,
  type ToastOptions,
  type ToastPosition,
} from "./components/feedback/toast";
export {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/feedback/tooltip";
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./components/feedback/dropdown-menu";
export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "./components/feedback/popover";

/* ---------- Data display ---------- */
export { Separator } from "./components/data-display/separator";
export {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  type BreadcrumbLinkProps,
  type BreadcrumbSeparatorProps,
} from "./components/data-display/breadcrumb";
export { Pagination, type PaginationProps } from "./components/data-display/pagination";
export {
  RelativeTime,
  type RelativeTimeProps,
} from "./components/data-display/relative-time";
export {
  ListCard,
  type ListCardProps,
} from "./components/data-display/list-card";
export {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardMedia,
  CardTitle,
  type CardProps,
} from "./components/data-display/card";
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/data-display/table";
export {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "./components/data-display/tabs";

/* ---------- Patterns ---------- */
export {
  ArticleCard,
  ArticleCardGrid,
  type ArticleCardProps,
} from "./components/patterns/article-card";

/* ---------- Sidebar ---------- */
export {
  Sidebar,
  SidebarHeader,
  SidebarToggle,
  SidebarBrand,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarItem,
  SidebarFooter,
  SidebarSeparator,
  type SidebarProps,
  type SidebarToggleProps,
  type SidebarGroupLabelProps,
  type SidebarItemProps,
} from "./components/patterns/sidebar";

/* ---------- Editor ---------- */
export {
  RichTextEditor,
  type RichTextEditorProps,
} from "./components/editor/rich-text-editor";
export { EditorToolbar } from "./components/editor/editor-toolbar";
