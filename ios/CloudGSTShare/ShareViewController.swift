import UIKit
import UniformTypeIdentifiers

/// WhatsApp can supply several attachments per item, or several extension items.
/// Stage the whole selection locally; only a completed directory is visible to the app.
final class ShareViewController: UIViewController {
    private let status = UILabel()
    private let done = UIButton(type: .system)
    private var providers: [NSItemProvider] = []

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        status.numberOfLines = 0
        status.textAlignment = .center
        status.text = "CloudGST · फाइलें पढ़ रहे हैं…"
        done.setTitle("Done", for: .normal)
        done.addTarget(self, action: #selector(finish), for: .touchUpInside)
        done.isHidden = true
        let stack = UIStackView(arrangedSubviews: [status, done])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24)
        ])
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        providers = items.flatMap { $0.attachments ?? [] }.filter {
            $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        }
        guard (1...10).contains(providers.count) else {
            report("एक बार में 1–10 Photos या PDF चुनें।")
            return
        }
        guard let folder = RegistrationShareGroup.container else {
            report("फाइलें नहीं भेजी गईं। SideStore में CloudGST.ipa को Keep App Extensions के साथ अपडेट करें। फिर भी समस्या हो तो WhatsApp → Save to Files और CloudGST → New GST Reg → Photos / PDF चुनें।")
            return
        }
        var temp = folder.appendingPathComponent(".import-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: false,
                attributes: [.protectionKey: FileProtectionType.complete])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try temp.setResourceValues(values)
            load(0, into: temp)
        } catch { fail(temp) }
    }

    private func load(_ index: Int, into temp: URL) {
        if index == providers.count {
            do {
                let ready = temp.deletingLastPathComponent().appendingPathComponent("incoming-" + UUID().uuidString)
                try FileManager.default.moveItem(at: temp, to: ready)
                report("\(index) फाइलें तैयार हैं। Done दबाकर CloudGST खोलें और New Registration चुनें।")
            } catch { fail(temp) }
            return
        }
        let provider = providers[index]
        let kind = provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) ? UTType.pdf : UTType.image
        status.text = "CloudGST · \(index + 1) / \(providers.count)"
        provider.loadFileRepresentation(forTypeIdentifier: kind.identifier) { url, _ in
            // The provider URL is valid only for the duration of this callback.
            guard let url = url, let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                  size > 0, size <= 20 * 1024 * 1024 else { self.fail(temp); return }
            do {
                let name = String(format: "%02d-", index) + url.lastPathComponent
                try FileManager.default.copyItem(at: url, to: temp.appendingPathComponent(name))
                DispatchQueue.main.async { self.load(index + 1, into: temp) }
            } catch { self.fail(temp) }
        }
    }

    private func fail(_ temp: URL) {
        try? FileManager.default.removeItem(at: temp)
        report("Import नहीं हुआ। हर फाइल 20 MB तक रखें या CloudGST में Photos / PDF चुनें।")
    }

    private func report(_ message: String) {
        DispatchQueue.main.async {
            self.status.text = message
            self.done.isHidden = false
        }
    }

    @objc private func finish() {
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
}
