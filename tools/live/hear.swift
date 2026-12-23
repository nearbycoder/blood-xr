// Turns a recording into text with macOS's own recogniser, on this computer: hear <file.wav> <language>.
// Exit code 3 means that it doesn't know the language.
import AVFoundation
import Foundation
import Speech

@main struct Hear {
    static func main() async {
        do {
            let args = CommandLine.arguments
            guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: args.count > 2 ? args[2] : "en-US")) else {
                FileHandle.standardError.write(Data("language\n".utf8)); exit(3)
            }
            let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                FileHandle.standardError.write(Data("downloading\n".utf8))
                try await request.downloadAndInstall()
            }
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            async let heard: String = {
                var text = ""
                for try await result in transcriber.results { text += String(result.text.characters) }
                return text
            }()
            let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[1]))
            if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
            print(try await heard)
        } catch { FileHandle.standardError.write(Data("\(error)\n".utf8)); exit(1) }
    }
}
