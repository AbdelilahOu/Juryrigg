export default function Loader() {
  return (
    <div class="flex h-full items-center justify-center pt-8 text-[#fafafa]" role="status">
      <span class="h-4 w-4 animate-spin rounded-none border-2 border-current border-r-transparent" />
      <span class="sr-only">Loading</span>
    </div>
  );
}
