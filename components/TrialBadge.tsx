"use client";

// 试用徽标：订阅处于试用期才渲染，显示剩余天数（向上取整，不足一天按一天）。
// 非试用订阅不渲染任何徽标节点——「没有徽标」本身就是断言（TASK §3.7 f3）。
export function TrialBadge({ status, daysLeft }: { status: string; daysLeft: number }) {
  if (status !== "trial" || daysLeft <= 0) return null;
  return (
    <span data-testid="trial-badge" data-days-left={daysLeft}>
      试用中·剩余{daysLeft}天
    </span>
  );
}