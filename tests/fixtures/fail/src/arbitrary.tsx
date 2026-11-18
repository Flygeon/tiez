export function ArbitraryPanel() {
  return (
    <div className="grid grid-cols-[1fr_2fr] gap-4">
      <div className="w-[300px] p-4">固定宽度</div>
      <div className="bg-[#fff] px-6">任意色</div>
      <div className="text-[13px] py-2">任意字号</div>
    </div>
  );
}
