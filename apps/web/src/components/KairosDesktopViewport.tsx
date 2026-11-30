export default function KairosDesktopViewport({ address }: { address: string }) {
  return <iframe className="kairos-desktop-viewport" src={address} title="投研工作台" />
}
