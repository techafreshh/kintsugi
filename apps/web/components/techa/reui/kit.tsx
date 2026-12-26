"use client";

/**
 * Kintsugi's ReUI kit: wraps the vendored @techa/reui-blocks shared
 * primitives (Base UI + ReUI nova styling) as loosely typed components and
 * adds composed helpers adapted from the vendored ReUI blocks (AppShell2,
 * Dashboard1, Auth1/Auth4, Wizard1, Timeline1, AgentActivity1, Dialog2,
 * EmptyState1/2, Stats1, Chart9, DataGridFiltering1, Navbar1, Hero1,
 * HowItWorks1, Cta1, Card1, List5). Screens import these primitives instead
 * of raw HTML controls.
 */
import Link from "next/link";
import type React from "react";
import { cn } from "@/lib/utils";

import { Input as _Input } from "@/components/techa/reui-blocks/shared/ui/input.js";
import { Textarea as _Textarea } from "@/components/techa/reui-blocks/shared/ui/textarea.js";
import { Label as _Label } from "@/components/techa/reui-blocks/shared/ui/label.js";
import { Field as _Field, FieldContent as _FieldContent, FieldDescription as _FieldDescription, FieldError as _FieldError, FieldGroup as _FieldGroup, FieldLabel as _FieldLabel, FieldLegend as _FieldLegend, FieldSeparator as _FieldSeparator, FieldSet as _FieldSet, FieldTitle as _FieldTitle } from "@/components/techa/reui-blocks/shared/ui/field.js";
import { InputGroup as _InputGroup, InputGroupAddon as _InputGroupAddon, InputGroupButton as _InputGroupButton, InputGroupInput as _InputGroupInput, InputGroupText as _InputGroupText, InputGroupTextarea as _InputGroupTextarea } from "@/components/techa/reui-blocks/shared/ui/input-group.js";
import { Checkbox as _Checkbox } from "@/components/techa/reui-blocks/shared/ui/checkbox.js";
import { Switch as _Switch } from "@/components/techa/reui-blocks/shared/ui/switch.js";
import { Select as _Select, SelectContent as _SelectContent, SelectGroup as _SelectGroup, SelectItem as _SelectItem, SelectLabel as _SelectLabel, SelectScrollDownButton as _SelectScrollDownButton, SelectScrollUpButton as _SelectScrollUpButton, SelectSeparator as _SelectSeparator, SelectTrigger as _SelectTrigger, SelectValue as _SelectValue } from "@/components/techa/reui-blocks/shared/ui/select.js";
import { Dialog as _Dialog, DialogClose as _DialogClose, DialogContent as _DialogContent, DialogDescription as _DialogDescription, DialogFooter as _DialogFooter, DialogHeader as _DialogHeader, DialogOverlay as _DialogOverlay, DialogPortal as _DialogPortal, DialogTitle as _DialogTitle, DialogTrigger as _DialogTrigger } from "@/components/techa/reui-blocks/shared/ui/dialog.js";
import { AlertDialog as _AlertDialog, AlertDialogAction as _AlertDialogAction, AlertDialogCancel as _AlertDialogCancel, AlertDialogContent as _AlertDialogContent, AlertDialogDescription as _AlertDialogDescription, AlertDialogFooter as _AlertDialogFooter, AlertDialogHeader as _AlertDialogHeader, AlertDialogMedia as _AlertDialogMedia, AlertDialogOverlay as _AlertDialogOverlay, AlertDialogPortal as _AlertDialogPortal, AlertDialogTitle as _AlertDialogTitle, AlertDialogTrigger as _AlertDialogTrigger } from "@/components/techa/reui-blocks/shared/ui/alert-dialog.js";
import { Sheet as _Sheet, SheetClose as _SheetClose, SheetContent as _SheetContent, SheetDescription as _SheetDescription, SheetFooter as _SheetFooter, SheetHeader as _SheetHeader, SheetTitle as _SheetTitle, SheetTrigger as _SheetTrigger } from "@/components/techa/reui-blocks/shared/ui/sheet.js";
import { Tabs as _Tabs, TabsContent as _TabsContent, TabsList as _TabsList, TabsTrigger as _TabsTrigger } from "@/components/techa/reui-blocks/shared/ui/tabs.js";
import { DropdownMenu as _DropdownMenu, DropdownMenuCheckboxItem as _DropdownMenuCheckboxItem, DropdownMenuContent as _DropdownMenuContent, DropdownMenuGroup as _DropdownMenuGroup, DropdownMenuItem as _DropdownMenuItem, DropdownMenuLabel as _DropdownMenuLabel, DropdownMenuPortal as _DropdownMenuPortal, DropdownMenuRadioGroup as _DropdownMenuRadioGroup, DropdownMenuRadioItem as _DropdownMenuRadioItem, DropdownMenuSeparator as _DropdownMenuSeparator, DropdownMenuShortcut as _DropdownMenuShortcut, DropdownMenuSub as _DropdownMenuSub, DropdownMenuSubContent as _DropdownMenuSubContent, DropdownMenuSubTrigger as _DropdownMenuSubTrigger, DropdownMenuTrigger as _DropdownMenuTrigger } from "@/components/techa/reui-blocks/shared/ui/dropdown-menu.js";
import { Tooltip as _Tooltip, TooltipContent as _TooltipContent, TooltipProvider as _TooltipProvider, TooltipTrigger as _TooltipTrigger } from "@/components/techa/reui-blocks/shared/ui/tooltip.js";
import { Popover as _Popover, PopoverContent as _PopoverContent, PopoverDescription as _PopoverDescription, PopoverHeader as _PopoverHeader, PopoverTitle as _PopoverTitle, PopoverTrigger as _PopoverTrigger } from "@/components/techa/reui-blocks/shared/ui/popover.js";
import { Calendar as _Calendar } from "@/components/techa/reui-blocks/shared/ui/calendar.js";
import { Item as _Item, ItemActions as _ItemActions, ItemContent as _ItemContent, ItemDescription as _ItemDescription, ItemFooter as _ItemFooter, ItemGroup as _ItemGroup, ItemHeader as _ItemHeader, ItemMedia as _ItemMedia, ItemSeparator as _ItemSeparator, ItemTitle as _ItemTitle } from "@/components/techa/reui-blocks/shared/ui/item.js";
import { Empty as _Empty, EmptyContent as _EmptyContent, EmptyDescription as _EmptyDescription, EmptyHeader as _EmptyHeader, EmptyMedia as _EmptyMedia, EmptyTitle as _EmptyTitle } from "@/components/techa/reui-blocks/shared/ui/empty.js";
import { Skeleton as _Skeleton } from "@/components/techa/reui-blocks/shared/ui/skeleton.js";
import { Spinner as _Spinner } from "@/components/techa/reui-blocks/shared/ui/spinner.js";
import { Separator as _Separator } from "@/components/techa/reui-blocks/shared/ui/separator.js";
import { ScrollArea as _ScrollArea, ScrollBar as _ScrollBar } from "@/components/techa/reui-blocks/shared/ui/scroll-area.js";
import { Avatar as _Avatar, AvatarBadge as _AvatarBadge, AvatarFallback as _AvatarFallback, AvatarGroup as _AvatarGroup, AvatarGroupCount as _AvatarGroupCount, AvatarImage as _AvatarImage } from "@/components/techa/reui-blocks/shared/ui/avatar.js";
import { Breadcrumb as _Breadcrumb, BreadcrumbEllipsis as _BreadcrumbEllipsis, BreadcrumbItem as _BreadcrumbItem, BreadcrumbLink as _BreadcrumbLink, BreadcrumbList as _BreadcrumbList, BreadcrumbPage as _BreadcrumbPage, BreadcrumbSeparator as _BreadcrumbSeparator } from "@/components/techa/reui-blocks/shared/ui/breadcrumb.js";
import { Kbd as _Kbd } from "@/components/techa/reui-blocks/shared/ui/kbd.js";
import { Progress as _Progress, ProgressIndicator as _ProgressIndicator, ProgressLabel as _ProgressLabel, ProgressTrack as _ProgressTrack, ProgressValue as _ProgressValue } from "@/components/techa/reui-blocks/shared/ui/progress.js";
import { Collapsible as _Collapsible, CollapsibleContent as _CollapsibleContent, CollapsibleTrigger as _CollapsibleTrigger } from "@/components/techa/reui-blocks/shared/ui/collapsible.js";
import { Button as _Button, buttonVariants as _buttonVariants } from "@/components/techa/reui-blocks/shared/ui/button.js";
import { Sidebar as _Sidebar, SidebarContent as _SidebarContent, SidebarFooter as _SidebarFooter, SidebarGroup as _SidebarGroup, SidebarGroupAction as _SidebarGroupAction, SidebarGroupContent as _SidebarGroupContent, SidebarGroupLabel as _SidebarGroupLabel, SidebarHeader as _SidebarHeader, SidebarInput as _SidebarInput, SidebarInset as _SidebarInset, SidebarMenu as _SidebarMenu, SidebarMenuAction as _SidebarMenuAction, SidebarMenuBadge as _SidebarMenuBadge, SidebarMenuButton as _SidebarMenuButton, SidebarMenuItem as _SidebarMenuItem, SidebarMenuSkeleton as _SidebarMenuSkeleton, SidebarMenuSub as _SidebarMenuSub, SidebarMenuSubButton as _SidebarMenuSubButton, SidebarMenuSubItem as _SidebarMenuSubItem, SidebarProvider as _SidebarProvider, SidebarRail as _SidebarRail, SidebarSeparator as _SidebarSeparator, SidebarTrigger as _SidebarTrigger, useSidebar as _useSidebar } from "@/components/techa/reui-blocks/shared/ui/sidebar.js";
import { Toggle as _Toggle } from "@/components/techa/reui-blocks/shared/ui/toggle.js";
import { ToggleGroup as _ToggleGroup, ToggleGroupItem as _ToggleGroupItem } from "@/components/techa/reui-blocks/shared/ui/toggle-group.js";
import { Badge as _Badge, badgeVariants as _badgeVariants } from "@/components/techa/reui-blocks/shared/reui/badge.js";
import { Card as _Card, CardAction as _CardAction, CardContent as _CardContent, CardDescription as _CardDescription, CardFooter as _CardFooter, CardHeader as _CardHeader, CardTitle as _CardTitle } from "@/components/techa/reui-blocks/shared/ui/card.js";
import { Frame as _Frame, FrameDescription as _FrameDescription, FrameFooter as _FrameFooter, FrameHeader as _FrameHeader, FramePanel as _FramePanel, FrameTitle as _FrameTitle } from "@/components/techa/reui-blocks/shared/reui/frame.js";
import { Timeline as _Timeline, TimelineContent as _TimelineContent, TimelineDate as _TimelineDate, TimelineHeader as _TimelineHeader, TimelineIndicator as _TimelineIndicator, TimelineItem as _TimelineItem, TimelineSeparator as _TimelineSeparator, TimelineTitle as _TimelineTitle } from "@/components/techa/reui-blocks/shared/reui/timeline.js";
import { Stepper as _Stepper, StepperContent as _StepperContent, StepperDescription as _StepperDescription, StepperIndicator as _StepperIndicator, StepperItem as _StepperItem, StepperNav as _StepperNav, StepperPanel as _StepperPanel, StepperSeparator as _StepperSeparator, StepperTitle as _StepperTitle, StepperTrigger as _StepperTrigger, useStepItem as _useStepItem, useStepper as _useStepper } from "@/components/techa/reui-blocks/shared/reui/stepper.js";
import { IconTile as _IconTile } from "@/components/techa/reui-blocks/shared/reui/icon-tile.js";
import { ChartContainer as _ChartContainer, ChartLegend as _ChartLegend, ChartLegendContent as _ChartLegendContent, ChartTooltip as _ChartTooltip, ChartTooltipContent as _ChartTooltipContent } from "@/components/techa/reui-blocks/shared/ui/chart.js";
import { IconPlaceholder as _IconPlaceholder } from "@/components/techa/reui-blocks/shared/app/icon-placeholder.js";

export const Input: any = _Input;
export const Textarea: any = _Textarea;
export const Label: any = _Label;
export const Field: any = _Field;
export const FieldContent: any = _FieldContent;
export const FieldDescription: any = _FieldDescription;
export const FieldError: any = _FieldError;
export const FieldGroup: any = _FieldGroup;
export const FieldLabel: any = _FieldLabel;
export const FieldLegend: any = _FieldLegend;
export const FieldSeparator: any = _FieldSeparator;
export const FieldSet: any = _FieldSet;
export const FieldTitle: any = _FieldTitle;
export const InputGroup: any = _InputGroup;
export const InputGroupAddon: any = _InputGroupAddon;
export const InputGroupButton: any = _InputGroupButton;
export const InputGroupInput: any = _InputGroupInput;
export const InputGroupText: any = _InputGroupText;
export const InputGroupTextarea: any = _InputGroupTextarea;
export const Checkbox: any = _Checkbox;
export const Switch: any = _Switch;
export const Select: any = _Select;
export const SelectContent: any = _SelectContent;
export const SelectGroup: any = _SelectGroup;
export const SelectItem: any = _SelectItem;
export const SelectLabel: any = _SelectLabel;
export const SelectScrollDownButton: any = _SelectScrollDownButton;
export const SelectScrollUpButton: any = _SelectScrollUpButton;
export const SelectSeparator: any = _SelectSeparator;
export const SelectTrigger: any = _SelectTrigger;
export const SelectValue: any = _SelectValue;
export const Dialog: any = _Dialog;
export const DialogClose: any = _DialogClose;
export const DialogContent: any = _DialogContent;
export const DialogDescription: any = _DialogDescription;
export const DialogFooter: any = _DialogFooter;
export const DialogHeader: any = _DialogHeader;
export const DialogOverlay: any = _DialogOverlay;
export const DialogPortal: any = _DialogPortal;
export const DialogTitle: any = _DialogTitle;
export const DialogTrigger: any = _DialogTrigger;
export const AlertDialog: any = _AlertDialog;
export const AlertDialogAction: any = _AlertDialogAction;
export const AlertDialogCancel: any = _AlertDialogCancel;
export const AlertDialogContent: any = _AlertDialogContent;
export const AlertDialogDescription: any = _AlertDialogDescription;
export const AlertDialogFooter: any = _AlertDialogFooter;
export const AlertDialogHeader: any = _AlertDialogHeader;
export const AlertDialogMedia: any = _AlertDialogMedia;
export const AlertDialogOverlay: any = _AlertDialogOverlay;
export const AlertDialogPortal: any = _AlertDialogPortal;
export const AlertDialogTitle: any = _AlertDialogTitle;
export const AlertDialogTrigger: any = _AlertDialogTrigger;
export const Sheet: any = _Sheet;
export const SheetClose: any = _SheetClose;
export const SheetContent: any = _SheetContent;
export const SheetDescription: any = _SheetDescription;
export const SheetFooter: any = _SheetFooter;
export const SheetHeader: any = _SheetHeader;
export const SheetTitle: any = _SheetTitle;
export const SheetTrigger: any = _SheetTrigger;
export const Tabs: any = _Tabs;
export const TabsContent: any = _TabsContent;
export const TabsList: any = _TabsList;
export const TabsTrigger: any = _TabsTrigger;
export const DropdownMenu: any = _DropdownMenu;
export const DropdownMenuCheckboxItem: any = _DropdownMenuCheckboxItem;
export const DropdownMenuContent: any = _DropdownMenuContent;
export const DropdownMenuGroup: any = _DropdownMenuGroup;
export const DropdownMenuItem: any = _DropdownMenuItem;
export const DropdownMenuLabel: any = _DropdownMenuLabel;
export const DropdownMenuPortal: any = _DropdownMenuPortal;
export const DropdownMenuRadioGroup: any = _DropdownMenuRadioGroup;
export const DropdownMenuRadioItem: any = _DropdownMenuRadioItem;
export const DropdownMenuSeparator: any = _DropdownMenuSeparator;
export const DropdownMenuShortcut: any = _DropdownMenuShortcut;
export const DropdownMenuSub: any = _DropdownMenuSub;
export const DropdownMenuSubContent: any = _DropdownMenuSubContent;
export const DropdownMenuSubTrigger: any = _DropdownMenuSubTrigger;
export const DropdownMenuTrigger: any = _DropdownMenuTrigger;
export const Tooltip: any = _Tooltip;
export const TooltipContent: any = _TooltipContent;
export const TooltipProvider: any = _TooltipProvider;
export const TooltipTrigger: any = _TooltipTrigger;
export const Popover: any = _Popover;
export const PopoverContent: any = _PopoverContent;
export const PopoverDescription: any = _PopoverDescription;
export const PopoverHeader: any = _PopoverHeader;
export const PopoverTitle: any = _PopoverTitle;
export const PopoverTrigger: any = _PopoverTrigger;
export const Calendar: any = _Calendar;
export const Item: any = _Item;
export const ItemActions: any = _ItemActions;
export const ItemContent: any = _ItemContent;
export const ItemDescription: any = _ItemDescription;
export const ItemFooter: any = _ItemFooter;
export const ItemGroup: any = _ItemGroup;
export const ItemHeader: any = _ItemHeader;
export const ItemMedia: any = _ItemMedia;
export const ItemSeparator: any = _ItemSeparator;
export const ItemTitle: any = _ItemTitle;
export const Empty: any = _Empty;
export const EmptyContent: any = _EmptyContent;
export const EmptyDescription: any = _EmptyDescription;
export const EmptyHeader: any = _EmptyHeader;
export const EmptyMedia: any = _EmptyMedia;
export const EmptyTitle: any = _EmptyTitle;
export const Skeleton: any = _Skeleton;
export const Spinner: any = _Spinner;
export const Separator: any = _Separator;
export const ScrollArea: any = _ScrollArea;
export const ScrollBar: any = _ScrollBar;
export const Avatar: any = _Avatar;
export const AvatarBadge: any = _AvatarBadge;
export const AvatarFallback: any = _AvatarFallback;
export const AvatarGroup: any = _AvatarGroup;
export const AvatarGroupCount: any = _AvatarGroupCount;
export const AvatarImage: any = _AvatarImage;
export const Breadcrumb: any = _Breadcrumb;
export const BreadcrumbEllipsis: any = _BreadcrumbEllipsis;
export const BreadcrumbItem: any = _BreadcrumbItem;
export const BreadcrumbLink: any = _BreadcrumbLink;
export const BreadcrumbList: any = _BreadcrumbList;
export const BreadcrumbPage: any = _BreadcrumbPage;
export const BreadcrumbSeparator: any = _BreadcrumbSeparator;
export const Kbd: any = _Kbd;
export const Progress: any = _Progress;
export const ProgressIndicator: any = _ProgressIndicator;
export const ProgressLabel: any = _ProgressLabel;
export const ProgressTrack: any = _ProgressTrack;
export const ProgressValue: any = _ProgressValue;
export const Collapsible: any = _Collapsible;
export const CollapsibleContent: any = _CollapsibleContent;
export const CollapsibleTrigger: any = _CollapsibleTrigger;
export const Button: any = _Button;
export const buttonVariants: any = _buttonVariants;
export const Sidebar: any = _Sidebar;
export const SidebarContent: any = _SidebarContent;
export const SidebarFooter: any = _SidebarFooter;
export const SidebarGroup: any = _SidebarGroup;
export const SidebarGroupAction: any = _SidebarGroupAction;
export const SidebarGroupContent: any = _SidebarGroupContent;
export const SidebarGroupLabel: any = _SidebarGroupLabel;
export const SidebarHeader: any = _SidebarHeader;
export const SidebarInput: any = _SidebarInput;
export const SidebarInset: any = _SidebarInset;
export const SidebarMenu: any = _SidebarMenu;
export const SidebarMenuAction: any = _SidebarMenuAction;
export const SidebarMenuBadge: any = _SidebarMenuBadge;
export const SidebarMenuButton: any = _SidebarMenuButton;
export const SidebarMenuItem: any = _SidebarMenuItem;
export const SidebarMenuSkeleton: any = _SidebarMenuSkeleton;
export const SidebarMenuSub: any = _SidebarMenuSub;
export const SidebarMenuSubButton: any = _SidebarMenuSubButton;
export const SidebarMenuSubItem: any = _SidebarMenuSubItem;
export const SidebarProvider: any = _SidebarProvider;
export const SidebarRail: any = _SidebarRail;
export const SidebarSeparator: any = _SidebarSeparator;
export const SidebarTrigger: any = _SidebarTrigger;
export const useSidebar: any = _useSidebar;
export const Toggle: any = _Toggle;
export const ToggleGroup: any = _ToggleGroup;
export const ToggleGroupItem: any = _ToggleGroupItem;
export const Badge: any = _Badge;
export const badgeVariants: any = _badgeVariants;
export const Card: any = _Card;
export const CardAction: any = _CardAction;
export const CardContent: any = _CardContent;
export const CardDescription: any = _CardDescription;
export const CardFooter: any = _CardFooter;
export const CardHeader: any = _CardHeader;
export const CardTitle: any = _CardTitle;
export const Frame: any = _Frame;
export const FrameDescription: any = _FrameDescription;
export const FrameFooter: any = _FrameFooter;
export const FrameHeader: any = _FrameHeader;
export const FramePanel: any = _FramePanel;
export const FrameTitle: any = _FrameTitle;
export const Timeline: any = _Timeline;
export const TimelineContent: any = _TimelineContent;
export const TimelineDate: any = _TimelineDate;
export const TimelineHeader: any = _TimelineHeader;
export const TimelineIndicator: any = _TimelineIndicator;
export const TimelineItem: any = _TimelineItem;
export const TimelineSeparator: any = _TimelineSeparator;
export const TimelineTitle: any = _TimelineTitle;
export const Stepper: any = _Stepper;
export const StepperContent: any = _StepperContent;
export const StepperDescription: any = _StepperDescription;
export const StepperIndicator: any = _StepperIndicator;
export const StepperItem: any = _StepperItem;
export const StepperNav: any = _StepperNav;
export const StepperPanel: any = _StepperPanel;
export const StepperSeparator: any = _StepperSeparator;
export const StepperTitle: any = _StepperTitle;
export const StepperTrigger: any = _StepperTrigger;
export const useStepItem: any = _useStepItem;
export const useStepper: any = _useStepper;
export const IconTile: any = _IconTile;
export const ChartContainer: any = _ChartContainer;
export const ChartLegend: any = _ChartLegend;
export const ChartLegendContent: any = _ChartLegendContent;
export const ChartTooltip: any = _ChartTooltip;
export const ChartTooltipContent: any = _ChartTooltipContent;
export const IconPlaceholder: any = _IconPlaceholder;

export type BadgeTone =
  | "default"
  | "outline"
  | "secondary"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "destructive"
  | "neutral";

/** Maps Kintsugi semantic tones onto ReUI's Badge variants. */
export function badgeVariant(tone: string | undefined): string {
  switch (tone) {
    case "success":
      return "success-light";
    case "warning":
      return "warning-light";
    case "error":
    case "destructive":
      return "destructive-light";
    case "info":
      return "info-light";
    case "secondary":
    case "neutral":
      return "secondary";
    case "outline":
      return "outline";
    case "default":
      return "default";
    default:
      return "outline";
  }
}

/** Legacy-compatible alias used by status helpers. */
export function toBadgeVariant(tone: string | undefined): string {
  return badgeVariant(tone);
}

export type ButtonVariant =
  | "primary"
  | "default"
  | "outline"
  | "ghost"
  | "danger"
  | "destructive"
  | "secondary"
  | "link";

export interface ButtonSizeOptions {
  size?: "xs" | "sm" | "md" | "default" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg";
  variant?: ButtonVariant;
  className?: string;
}

/** Returns ReUI's Button class recipe for links and custom triggers. */
export function buttonClass(
  variant: ButtonVariant = "primary",
  size: ButtonSizeOptions["size"] = "md",
  className?: string,
): string {
  const mappedVariant =
    variant === "primary"
      ? "default"
      : variant === "danger"
        ? "destructive"
        : variant;
  const mappedSize = size === "md" ? "default" : size;
  return cn(
    buttonVariants({ variant: mappedVariant, size: mappedSize }) as string,
    className,
  );
}

/** ReUI Button rendered as a Next.js link. */
export function ButtonLink({
  href,
  variant = "outline",
  size = "sm",
  className,
  children,
  ...props
}: ButtonSizeOptions & {
  href: string;
  children: React.ReactNode;
  [key: string]: unknown;
}): React.ReactElement {
  const mappedVariant =
    variant === "primary"
      ? "default"
      : variant === "danger"
        ? "destructive"
        : variant;
  const mappedSize = size === "md" ? "default" : size;
  return (
    <Button
      nativeButton={false}
      variant={mappedVariant}
      size={mappedSize}
      className={className}
      render={<Link href={href} />}
      {...props}
    >
      {children}
    </Button>
  );
}

/** ReUI lucide icon wrapper (default icon library = lucide). */
export function Icon({
  name,
  size = 16,
  className,
  ...props
}: {
  name: string;
  size?: number;
  className?: string;
  [key: string]: unknown;
}): React.ReactElement {
  return (
    <IconPlaceholder
      lucide={name}
      width={size}
      height={size}
      className={cn("size-4 shrink-0", className)}
      aria-hidden="true"
      {...props}
    />
  );
}

const CALLOUT_VARIANTS: Record<string, string> = {
  info: "border-info/25 bg-info/10 text-info-foreground",
  success: "border-success/25 bg-success/10 text-success-foreground",
  warning: "border-warning/25 bg-warning/10 text-warning-foreground",
  error: "border-destructive/25 bg-destructive/10 text-destructive-foreground",
};

/** ReUI-token callout used for notices, alerts, and inline validation errors. */
export function Callout({
  variant = "info",
  title,
  children,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: "info" | "success" | "warning" | "error";
  title?: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg border px-3.5 py-3 text-sm",
        CALLOUT_VARIANTS[variant],
        className,
      )}
      {...props}
    >
      {title !== undefined ? (
        <p className="text-sm font-medium">{title}</p>
      ) : null}
      {children}
    </div>
  );
}

/** ReUI Card panel with a real heading, description, action slot, and footer. */
export function Panel({
  title,
  description,
  badge,
  action,
  footer,
  children,
  className,
  contentClassName,
  headingId,
  headingLevel = 2,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  headingId?: string;
  headingLevel?: 2 | 3;
}): React.ReactElement {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <Card className={cn("min-w-0", className)}>
      {title !== undefined || description !== undefined || action !== undefined ? (
        <CardHeader>
          {title !== undefined || badge !== undefined ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {title !== undefined ? (
                <Heading
                  id={headingId}
                  className="cn-font-heading min-w-0 text-base leading-snug font-medium"
                >
                  {title}
                </Heading>
              ) : null}
              {badge}
            </div>
          ) : null}
          {description !== undefined ? (
            <CardDescription className="max-w-2xl text-pretty">
              {description}
            </CardDescription>
          ) : null}
          {action !== undefined ? <CardAction>{action}</CardAction> : null}
        </CardHeader>
      ) : null}
      {children !== undefined ? (
        <CardContent className={cn("min-w-0", contentClassName)}>
          {children}
        </CardContent>
      ) : null}
      {footer !== undefined ? <CardFooter>{footer}</CardFooter> : null}
    </Card>
  );
}

/** ReUI EmptyState adapted from EmptyState1/2 with the stacked-card motif. */
export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <Empty
      className={cn("border-solid bg-card px-6 py-10 text-center", className)}
    >
      <EmptyHeader className="max-w-xl">
        <div className="relative mb-3 h-14 w-48" aria-hidden="true">
          <div className="bg-muted border-border absolute inset-x-6 top-0 h-3 rounded-lg border" />
          <div className="bg-card border-border absolute inset-x-3 top-3 flex h-10 items-center gap-2 rounded-lg border px-3 shadow-sm">
            <div className="bg-muted size-6 shrink-0 rounded" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="bg-muted h-2 w-3/4 rounded" />
              <div className="bg-muted h-2 w-1/2 rounded" />
            </div>
          </div>
        </div>
        <EmptyTitle
          role="heading"
          aria-level={2}
          className="cn-font-heading text-lg font-semibold"
        >
          {title}
        </EmptyTitle>
        {description !== undefined ? (
          <EmptyDescription className="text-sm/relaxed">
            {description}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action !== undefined ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

export interface DataTableColumn {
  key: string;
  label: React.ReactNode;
  className?: string;
}

export interface DataTableRow {
  key: string;
  className?: string;
  dataState?: string;
  onClick?: React.MouseEventHandler<HTMLTableRowElement>;
  cells: React.ReactNode[];
}

/** ReUI data-grid styled table (adapted from DataGridFiltering1's table area). */
export function DataTable({
  label,
  columns,
  rows,
  minWidthClassName = "min-w-[44rem]",
}: {
  label: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  minWidthClassName?: string;
}): React.ReactElement {
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card">
      <table
        aria-label={label}
        className={cn("w-full caption-bottom border-collapse text-sm", minWidthClassName)}
      >
        <thead className="bg-muted/50">
          <tr className="border-b border-border">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  "h-10 px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground",
                  column.className,
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              data-state={row.dataState}
              onClick={row.onClick}
              className={cn(
                "border-b border-border transition-colors last:border-b-0",
                row.onClick ? "cursor-pointer hover:bg-muted/40" : "",
                row.className,
              )}
            >
              {row.cells.map((cell, index) => (
                <td
                  key={columns[index]?.key ?? index}
                  className={cn("px-3 py-2.5 align-middle", columns[index]?.className)}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** ReUI Base UI Select with a plain option list. */
export function SelectField({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
  "aria-describedby": describedBy,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-describedby"?: string;
}): React.ReactElement {
  const items = options.map((option) => ({ ...option }));
  const selected = items.find((item) => item.value === value) ?? null;
  return (
    <Select
      value={selected}
      items={items}
      disabled={disabled}
      onValueChange={(next: { value: string } | null) => {
        if (next !== null) onValueChange(next.value);
      }}
    >
      <SelectTrigger
        id={id}
        aria-describedby={describedBy}
        className={cn("w-full min-w-0", className)}
      >
        <SelectValue>
          {(current: { label?: string } | null) =>
            current?.label ?? placeholder ?? ""
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map((option) => (
            <SelectItem
              key={option.value}
              value={option}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** Page title block shared across screens. */
export function PageHeader({
  title,
  description,
  actions,
  badge,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
  eyebrow?: React.ReactNode;
}): React.ReactElement {
  return (
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow !== undefined ? (
          <p className="text-muted-foreground text-xs font-medium">{eyebrow}</p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="cn-font-heading text-balance text-2xl font-semibold tracking-tight">
            {title}
          </h1>
          {badge}
        </div>
        {description !== undefined ? (
          <p className="text-muted-foreground max-w-2xl text-pretty text-sm">
            {description}
          </p>
        ) : null}
      </div>
      {actions}
    </header>
  );
}
