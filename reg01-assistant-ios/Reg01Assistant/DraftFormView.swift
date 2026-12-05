import SwiftUI
import UIKit

struct DraftFormView: View {
    @Binding var draft: Reg01Draft
    var onSave: () -> Void
    var onGenerateNoc: () -> Void

    @State private var newHsnCode: String = ""
    @State private var newHsnDesc: String = ""

    var body: some View {
        Form {
            // ---- Quick Etsy Carpet Preset & Status Tracker ----
            Section(header: Text("Status & Quick Presets")) {
                Picker("Status", selection: $draft.status) {
                    ForEach(Reg01Status.allCases) { s in
                        Text(s.rawValue).tag(s)
                    }
                }
                .pickerStyle(.segmented)

                HStack {
                    TextField("TRN (15-digit)", text: $draft.trn)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                    if !draft.trn.isEmpty {
                        Button("Copy") { UIPasteboard.general.string = draft.trn }
                            .buttonStyle(.bordered)
                    }
                }

                HStack {
                    TextField("ARN (after submission)", text: $draft.arn)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                    TextField("GSTIN (when approved)", text: $draft.gstin)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                }

                Menu {
                    ForEach(Reg01Preset.allCases) { preset in
                        Button(preset.rawValue) {
                            draft.hsnCodes = preset.hsnCodes
                            draft.ppobNatureOfBusiness = preset.natureOfBusiness
                            draft.constitution = "Proprietorship"
                            draft.reasonToObtain = "Voluntary Basis"
                            onSave()
                        }
                    }
                } label: {
                    Label("Apply Business Preset (Etsy Carpet / Handloom / Wood)", systemImage: "sparkles")
                        .font(.subheadline.weight(.semibold))
                }
            }

            // ---- Part A: New Registration ----
            Section(header: Text("Part A · New Registration (TRN)")) {
                Picker("State / UT (All India)", selection: $draft.state) {
                    ForEach(IndianStates.all, id: \.self) { st in
                        Text(st).tag(st)
                    }
                }
                .onChange(of: draft.state) { _ in
                    draft.ppobState = draft.state
                    draft.resState = draft.state
                    onSave()
                }

                TextField("District (e.g. Bhadohi / Mirzapur / Jaipur)", text: $draft.district)
                    .onChange(of: draft.district) { _ in
                        if draft.ppobDistrict.isEmpty { draft.ppobDistrict = draft.district }
                        if draft.resDistrict.isEmpty { draft.resDistrict = draft.district }
                    }

                TextField("Legal Name (Exact as per PAN)", text: $draft.legalName)
                    .textInputAutocapitalization(.characters)

                HStack {
                    TextField("PAN (e.g. ABCDE1234F)", text: $draft.pan)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                        .onChange(of: draft.pan) { v in
                            let clean = v.uppercased().filter { $0.isLetter || $0.isNumber }
                            if clean != v { draft.pan = String(clean.prefix(10)) }
                        }
                    if !draft.pan.isEmpty {
                        Image(systemName: draft.isPanValid ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundColor(draft.isPanValid ? .green : .orange)
                    }
                }

                TextField("Email Address (GST OTP Email)", text: $draft.email)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .disableAutocorrection(true)

                TextField("Mobile Number (10-digit)", text: $draft.mobile)
                    .keyboardType(.numberPad)

                Button {
                    draft.splitLegalNameToPromoter()
                    draft.syncStateDistrictFromPartA()
                    onSave()
                } label: {
                    Label("Auto-Fill Promoter Name & State from Part A", systemImage: "arrow.down.doc")
                        .font(.caption.weight(.semibold))
                }
            }

            // ---- Part B: Business Details ----
            Section(header: Text("Part B · Business Details")) {
                TextField("Trade Name (e.g. Royal Carpet Exports)", text: $draft.tradeName)

                Picker("Constitution", selection: $draft.constitution) {
                    ForEach(IndianStates.constitutions, id: \.self) { c in
                        Text(c).tag(c)
                    }
                }

                Picker("Reason to Obtain Registration", selection: $draft.reasonToObtain) {
                    ForEach(IndianStates.reasonsToRegister, id: \.self) { r in
                        Text(r).tag(r)
                    }
                }

                TextField("Commencement Date (DD/MM/YYYY)", text: $draft.commencementDate)
                    .keyboardType(.numbersAndPunctuation)
            }

            // ---- Part B: Promoter / Proprietor ----
            Section(header: Text("Part B · Promoter / Proprietor")) {
                HStack {
                    TextField("First Name", text: $draft.firstName)
                    TextField("Middle", text: $draft.middleName)
                    TextField("Last Name", text: $draft.lastName)
                }
                HStack {
                    TextField("Father First", text: $draft.fatherFirstName)
                    TextField("Middle", text: $draft.fatherMiddleName)
                    TextField("Father Last", text: $draft.fatherLastName)
                }
                HStack {
                    TextField("DOB (DD/MM/YYYY)", text: $draft.dob)
                        .keyboardType(.numbersAndPunctuation)
                    Picker("Gender", selection: $draft.gender) {
                        Text("Male").tag("Male")
                        Text("Female").tag("Female")
                        Text("Others").tag("Others")
                    }
                    .pickerStyle(.segmented)
                }
                TextField("Designation (Proprietor)", text: $draft.designation)
                Toggle("Also Primary Authorized Signatory", isOn: $draft.isAuthorizedSignatory)
            }

            // ---- Part B: Principal Place of Business (PPOB) ----
            Section(header: Text("Part B · Principal Place of Business (PPOB)")) {
                HStack {
                    TextField("Building / Flat No.", text: $draft.ppobBuildingNo)
                    TextField("Floor No.", text: $draft.ppobFloorNo)
                }
                TextField("Name of Premises / Building", text: $draft.ppobBuildingName)
                TextField("Road / Street", text: $draft.ppobRoad)
                TextField("Locality / Sub-Locality / Village", text: $draft.ppobLocality)
                HStack {
                    TextField("City / Town", text: $draft.ppobCity)
                    TextField("PIN Code", text: $draft.ppobPinCode)
                        .keyboardType(.numberPad)
                }
                Picker("PPOB State", selection: $draft.ppobState) {
                    ForEach(IndianStates.all, id: \.self) { st in
                        Text(st).tag(st)
                    }
                }
                TextField("PPOB District", text: $draft.ppobDistrict)

                Picker("Nature of Possession", selection: $draft.ppobNatureOfPossession) {
                    ForEach(IndianStates.possessions, id: \.self) { p in
                        Text(p).tag(p)
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("Nature of Business Activity")
                        .font(.caption.weight(.semibold))
                        .foregroundColor(.secondary)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 6)], spacing: 6) {
                        ForEach(IndianStates.natureOfBusinessOptions, id: \.self) { opt in
                            let selected = draft.ppobNatureOfBusiness.contains(opt)
                            Button {
                                if selected {
                                    draft.ppobNatureOfBusiness.removeAll(where: { $0 == opt })
                                } else {
                                    draft.ppobNatureOfBusiness.append(opt)
                                }
                                onSave()
                            } label: {
                                Text(opt)
                                    .font(.caption2.weight(.semibold))
                                    .lineLimit(1)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 5)
                                    .frame(maxWidth: .infinity)
                                    .background(selected ? Color(red: 0.07, green: 0.15, blue: 0.36) : Color(.secondarySystemFill))
                                    .foregroundColor(selected ? .white : .primary)
                                    .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                Button {
                    draft.copyPpobToResidential()
                    onSave()
                } label: {
                    Label("Copy Business Address → Promoter Residential Address", systemImage: "doc.on.doc")
                        .font(.caption.weight(.semibold))
                }
            }

            // ---- Promoter Residential Address ----
            Section(header: Text("Promoter Residential Address")) {
                HStack {
                    TextField("Flat / House No.", text: $draft.resBuildingNo)
                    TextField("Floor", text: $draft.resFloorNo)
                }
                TextField("Building / Locality", text: $draft.resLocality)
                TextField("Road / Street", text: $draft.resRoad)
                HStack {
                    TextField("City / Village", text: $draft.resCity)
                    TextField("PIN Code", text: $draft.resPinCode)
                        .keyboardType(.numberPad)
                }
                HStack {
                    TextField("State", text: $draft.resState)
                    TextField("District", text: $draft.resDistrict)
                }
            }

            // ---- NOC / Consent Letter Details ----
            Section(header: Text("NOC / Consent Letter Owner Details")) {
                TextField("Property Owner Full Name", text: $draft.ownerName)
                TextField("Owner's Father / Husband Name", text: $draft.ownerFatherName)
                Picker("Relation with Proprietor", selection: $draft.ownerRelation) {
                    ForEach(IndianStates.ownerRelations, id: \.self) { rel in
                        Text(rel).tag(rel)
                    }
                }
                TextField("Consent Date (DD/MM/YYYY)", text: $draft.consentDate)

                Button {
                    onSave()
                    onGenerateNoc()
                } label: {
                    Label("Generate Ready-to-Upload NOC PDF (≤ 100 KB)", systemImage: "doc.richtext")
                        .font(.subheadline.weight(.bold))
                }
            }

            // ---- Top 5 Carpet / Goods HSN Codes ----
            Section(header: Text("Goods & Services · Top 5 HSN Codes (\(draft.hsnCodes.count)/5)")) {
                ForEach(draft.hsnCodes) { item in
                    HStack {
                        Text(item.code)
                            .font(.system(.subheadline, design: .monospaced).weight(.bold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.blue.opacity(0.12))
                            .cornerRadius(6)
                        Text(item.description)
                            .font(.caption)
                            .foregroundColor(.secondary)
                        Spacer()
                        Button(role: .destructive) {
                            draft.hsnCodes.removeAll(where: { $0.id == item.id })
                            onSave()
                        } label: {
                            Image(systemName: "minus.circle.fill")
                        }
                        .buttonStyle(.borderless)
                    }
                }

                if draft.hsnCodes.count < 5 {
                    HStack {
                        TextField("HSN (4-digit)", text: $newHsnCode)
                            .keyboardType(.numberPad)
                            .frame(width: 90)
                        TextField("Description", text: $newHsnDesc)
                        Button("Add") {
                            let code = newHsnCode.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !code.isEmpty else { return }
                            draft.hsnCodes.append(HsnItem(code: code, description: newHsnDesc.isEmpty ? "Carpet / Goods" : newHsnDesc))
                            newHsnCode = ""
                            newHsnDesc = ""
                            onSave()
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
            }
        }
        .onChange(of: draft) { _ in
            onSave()
        }
    }
}
