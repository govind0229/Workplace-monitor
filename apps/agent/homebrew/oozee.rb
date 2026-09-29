class Oozee < Formula
  desc "Workspace activity tracker and status sync monitor"
  homepage "https://oozee.co.in"
  url "https://github.com/user/workplace-monitor/archive/refs/tags/v1.0.0.tar.gz"
  sha256 "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  license "MIT"

  depends_on "node"

  def install
    libexec.install Dir["*"]
    # Write execution shim script
    (bin/"oozee").write <<~EOS
      #!/bin/bash
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/server.js" "$@"
    EOS
  end

  def post_install
    # Initialize workspace directories if needed
  end

  service do
    run [opt_bin/"oozee"]
    keep_alive true
    log_path var/"log/oozee.log"
    error_log_path var/"log/oozee.log"
  end

  test do
    system "#{bin}/oozee", "--version"
  end
end
