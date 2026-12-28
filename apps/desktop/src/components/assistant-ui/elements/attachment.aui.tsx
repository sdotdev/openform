// @ts-nocheck: from a component registry, which does not use our stricter options.
"use client";

import type { FC, ReactElement } from "react";
import { AttachmentPrimitive, ComposerPrimitive } from "@assistant-ui/react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@openform/ui/components/tooltip";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogTrigger,
} from "@openform/ui/components/dialog";
import { Avatar, AvatarImage, AvatarFallback } from "@openform/ui/components/avatar";
import * as Shared from "./attachment.shared";

const primitives = {
  Tooltip,
  TooltipProvider,
  TooltipContent,
  Dialog,
  DialogContent,
  DialogTitle,
  Avatar,
  AvatarImage,
  AvatarFallback,
  avatarClassName: "after:hidden",
  renderDialogTrigger: (child: ReactElement) => (
    <DialogTrigger
      className="aui-attachment-preview-trigger cursor-zoom-in"
      nativeButton={false}
      render={child}
    />
  ),
  renderTooltipTrigger: (child: ReactElement) => (
    <TooltipTrigger render={child} />
  ),
  renderRemove: (child: ReactElement) => (
    <AttachmentPrimitive.Remove render={child} />
  ),
};

export const UserMessageAttachments: FC = () => (
  <Shared.UserMessageAttachments primitives={primitives} />
);
export const ComposerAttachments: FC = () => (
  <Shared.ComposerAttachments primitives={primitives} />
);
export const ComposerAddAttachment: FC = () => (
  <ComposerPrimitive.AddAttachment render={Shared.addAttachmentButton()} />
);
