import UIKit

enum NocPdfGenerator {

    struct Result {
        let url: URL
        let byteCount: Int
    }

    /// Generates a GST-officer-ready Consent Letter / NOC PDF (~18–25 KB, well under the 100 KB REG-01 limit).
    static func generate(for draft: Reg01Draft) throws -> Result {
        let pageRect = CGRect(x: 0, y: 0, width: 595, height: 842) // A4 @ 72 dpi
        let margin: CGFloat = 52
        let contentWidth = pageRect.width - (margin * 2)

        let renderer = UIGraphicsPDFRenderer(bounds: pageRect)
        let pdfData = renderer.pdfData { ctx in
            ctx.beginPage()

            var y: CGFloat = 58

            // Double border frame
            let border = UIBezierPath(rect: CGRect(x: 28, y: 28, width: pageRect.width - 56, height: pageRect.height - 56))
            UIColor(red: 0.12, green: 0.22, blue: 0.42, alpha: 1).setStroke()
            border.lineWidth = 1.2
            border.stroke()

            // Title
            let titleStyle = NSMutableParagraphStyle()
            titleStyle.alignment = .center
            let titleAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.boldSystemFont(ofSize: 18),
                .foregroundColor: UIColor(red: 0.07, green: 0.15, blue: 0.36, alpha: 1),
                .paragraphStyle: titleStyle
            ]
            let titleStr = "CONSENT LETTER / NO OBJECTION CERTIFICATE (NOC)"
            let titleRect = CGRect(x: margin, y: y, width: contentWidth, height: 28)
            titleStr.draw(in: titleRect, withAttributes: titleAttrs)
            y += 26

            let subAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.boldSystemFont(ofSize: 12),
                .foregroundColor: UIColor.darkGray,
                .paragraphStyle: titleStyle
            ]
            "FOR GST REGISTRATION (FORM GST REG-01)".draw(
                in: CGRect(x: margin, y: y, width: contentWidth, height: 20),
                withAttributes: subAttrs
            )
            y += 24

            // Divider line
            let div = UIBezierPath()
            div.move(to: CGPoint(x: margin, y: y))
            div.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            UIColor.lightGray.setStroke()
            div.lineWidth = 0.8
            div.stroke()
            y += 20

            // Date & Place right-aligned
            let rightStyle = NSMutableParagraphStyle()
            rightStyle.alignment = .right
            let metaAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 11.5),
                .foregroundColor: UIColor.black,
                .paragraphStyle: rightStyle
            ]
            let placeText = !draft.ppobCity.isEmpty ? draft.ppobCity : (!draft.ppobDistrict.isEmpty ? draft.ppobDistrict : draft.ppobState)
            let dateText = draft.consentDate.isEmpty ? Reg01Draft.todayDDMMYYYY() : draft.consentDate
            "Date: \(dateText)\nPlace: \(placeText)".draw(
                in: CGRect(x: margin, y: y, width: contentWidth, height: 36),
                withAttributes: metaAttrs
            )
            y += 42

            // Heading
            let headingAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.boldSystemFont(ofSize: 13),
                .foregroundColor: UIColor.black,
                .paragraphStyle: titleStyle
            ]
            "TO WHOMSOEVER IT MAY CONCERN".draw(
                in: CGRect(x: margin, y: y, width: contentWidth, height: 22),
                withAttributes: headingAttrs
            )
            y += 32

            // Body paragraphs
            let bodyStyle = NSMutableParagraphStyle()
            bodyStyle.lineSpacing = 6
            bodyStyle.alignment = .justified

            let bodyAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 12),
                .foregroundColor: UIColor.black,
                .paragraphStyle: bodyStyle
            ]
            let boldAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.boldSystemFont(ofSize: 12),
                .foregroundColor: UIColor.black,
                .paragraphStyle: bodyStyle
            ]

            let owner = draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "__________________________" : draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines)
            let ownerFather = draft.ownerFatherName.trimmingCharacters(in: .whitespacesAndNewlines)
            let proprietor = draft.legalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "__________________________" : draft.legalName.trimmingCharacters(in: .whitespacesAndNewlines)
            let trade = draft.tradeName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? proprietor : draft.tradeName.trimmingCharacters(in: .whitespacesAndNewlines)
            let pan = draft.pan.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            let addr = draft.formattedPpobAddress.isEmpty
                ? "________________________________________________________________"
                : draft.formattedPpobAddress
            let relation = draft.ownerRelation.trimmingCharacters(in: .whitespacesAndNewlines)

            let p1 = NSMutableAttributedString(string: "I, ", attributes: bodyAttrs)
            p1.append(NSAttributedString(string: owner, attributes: boldAttrs))
            if !ownerFather.isEmpty {
                p1.append(NSAttributedString(string: " (S/o / W/o / D/o \(ownerFather))", attributes: bodyAttrs))
            }
            p1.append(NSAttributedString(string: ", am the lawful owner and in peaceful possession of the property situated at:\n\n", attributes: bodyAttrs))
            p1.append(NSAttributedString(string: addr, attributes: boldAttrs))
            p1.append(NSAttributedString(string: "\n\n(hereinafter referred to as the \"Said Premises\").", attributes: bodyAttrs))

            let p1Bounds = p1.boundingRect(with: CGSize(width: contentWidth, height: 300), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            p1.draw(in: CGRect(x: margin, y: y, width: contentWidth, height: p1Bounds.height + 6))
            y += p1Bounds.height + 22

            let p2 = NSMutableAttributedString(string: "I hereby state and confirm that I have ", attributes: bodyAttrs)
            p2.append(NSAttributedString(string: "NO OBJECTION", attributes: boldAttrs))
            p2.append(NSAttributedString(string: " whatsoever in allowing ", attributes: bodyAttrs))
            p2.append(NSAttributedString(string: proprietor, attributes: boldAttrs))
            if !relation.isEmpty && relation != "Property Owner" {
                p2.append(NSAttributedString(string: " (my \(relation.lowercased()) / family member)", attributes: bodyAttrs))
            }
            p2.append(NSAttributedString(string: ", Proprietor of ", attributes: bodyAttrs))
            p2.append(NSAttributedString(string: "M/s \(trade)", attributes: boldAttrs))
            if !pan.isEmpty {
                p2.append(NSAttributedString(string: " (PAN: \(pan))", attributes: boldAttrs))
            }
            p2.append(NSAttributedString(string: ", to use the Said Premises as their Principal Place of Business for carrying on their commercial / online e-commerce / export business activities and for obtaining registration under the Central / State Goods and Services Tax Act, 2017 (GST REG-01).", attributes: bodyAttrs))

            let p2Bounds = p2.boundingRect(with: CGSize(width: contentWidth, height: 300), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            p2.draw(in: CGRect(x: margin, y: y, width: contentWidth, height: p2Bounds.height + 6))
            y += p2Bounds.height + 20

            let p3 = NSAttributedString(
                string: "This Consent Letter / No Objection Certificate is issued freely without any rent or consideration (on consent basis) solely for the purpose of GST Registration and related statutory compliance with the GST Department.",
                attributes: bodyAttrs
            )
            let p3Bounds = p3.boundingRect(with: CGSize(width: contentWidth, height: 180), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            p3.draw(in: CGRect(x: margin, y: y, width: contentWidth, height: p3Bounds.height + 6))
            y += p3Bounds.height + 48

            // Signature blocks side by side
            let sigAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.boldSystemFont(ofSize: 11.5),
                .foregroundColor: UIColor.black
            ]
            let sigSubAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 10.5),
                .foregroundColor: UIColor.darkGray
            ]

            let leftX = margin
            let rightX = margin + (contentWidth / 2) + 16
            let colW = (contentWidth / 2) - 16

            // Lines
            let sigLine = UIBezierPath()
            sigLine.move(to: CGPoint(x: leftX, y: y + 34))
            sigLine.addLine(to: CGPoint(x: leftX + colW - 20, y: y + 34))
            sigLine.move(to: CGPoint(x: rightX, y: y + 34))
            sigLine.addLine(to: CGPoint(x: rightX + colW - 20, y: y + 34))
            UIColor.gray.setStroke()
            sigLine.lineWidth = 0.8
            sigLine.stroke()

            "Signature of Property Owner".draw(in: CGRect(x: leftX, y: y + 40, width: colW, height: 18), withAttributes: sigAttrs)
            "Name: \(owner)\nRelation: \(relation)".draw(in: CGRect(x: leftX, y: y + 58, width: colW, height: 34), withAttributes: sigSubAttrs)

            "Accepted By (Proprietor)".draw(in: CGRect(x: rightX, y: y + 40, width: colW, height: 18), withAttributes: sigAttrs)
            "Name: \(proprietor)\nFirm: M/s \(trade)".draw(in: CGRect(x: rightX, y: y + 58, width: colW, height: 34), withAttributes: sigSubAttrs)

            // Footer note
            let footStyle = NSMutableParagraphStyle()
            footStyle.alignment = .center
            let footAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.italicSystemFont(ofSize: 9.5),
                .foregroundColor: UIColor.gray,
                .paragraphStyle: footStyle
            ]
            "Enclosure: Self-attested copy of Electricity Bill / Property Ownership Proof of Property Owner.".draw(
                in: CGRect(x: margin, y: pageRect.height - 64, width: contentWidth, height: 18),
                withAttributes: footAttrs
            )
        }

        let safeName = draft.displayTitle
            .replacingOccurrences(of: "[^A-Za-z0-9]+", with: "_", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        let filename = "\(safeName.isEmpty ? "Client" : safeName)_NOC_Consent.pdf"
        let outURL = DraftStore.docsFolderURL().appendingPathComponent(filename)
        try pdfData.write(to: outURL, options: .atomic)
        return Result(url: outURL, byteCount: pdfData.count)
    }
}
