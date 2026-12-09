const { ALL_TIME_PREM_V15_QUALITY, ALL_TIME_PREM_V15_ROLES, ALL_TIME_PREM_V15_GK_STYLES, V14_ALL_TIME_PREM_IDS } = require('./allTimePremV15');
const V14_ALL_TIME_PREM_ID_SET = new Set(V14_ALL_TIME_PREM_IDS);
// Hidden multi-pack simulation profiles. The legacy filename is retained so upgrading from v5A only requires replacing the file.
// These values never leave the server. Individual player ratings/traits are deliberately not sent to clients.
// All-Time Prem: best 2-3 season Premier League peak + small sustained-excellence bonus.
// Current packs: 2026/27 current ability. All-Time World: career peak + small sustained-excellence lift. Chaos: strongest available pack version.

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const round1=n=>Math.round(n*10)/10;

// [peak-window quality, sustained-excellence bonus]
// Unlisted players use tier-based defaults; notable players are curated here so the model reflects their PL version.
const QUALITY = {
  // Goalkeepers
  'Peter Schmeichel':[95.5,1.0], 'Petr Cech':[95,1.5], 'Edwin van der Sar':[94.5,1.0],
  'David de Gea':[94,1.0], 'Alisson':[95,1.0], 'Pepe Reina':[89.5,1.0], 'Shay Given':[89,1.0],
  'Joe Hart':[89.5,1.0], 'Brad Friedel':[88.5,1.25], 'Hugo Lloris':[90,1.0], 'Jens Lehmann':[89.5,0.5],
  'Tim Howard':[87.5,0.75], 'Emiliano Martinez':[91,0.25], 'David Seaman':[94,1.0], 'Nigel Martyn':[89.5,0.75],
  'David James':[87.5,0.75], 'Mark Schwarzer':[87.5,1.0], 'Ederson':[93.5,1.0], 'Thibaut Courtois':[93.5,0.5],
  'Jordan Pickford':[89.5,0.75], 'Wojciech Szczesny':[88.5,0.5],

  // Full-backs / wing-backs
  'Ashley Cole':[95,1.0], 'Patrice Evra':[92.5,1.0], 'Andrew Robertson':[93.5,1.0], 'Leighton Baines':[90.5,1.0],
  'Gael Clichy':[88.5,0.75], 'John Arne Riise':[89,0.75], 'Cesar Azpilicueta':[90.5,1.25], 'Luke Shaw':[88.5,0.5],
  'Denis Irwin':[92.5,1.0], 'Graeme Le Saux':[88.5,0.5], 'Aleksandar Kolarov':[88,0.5], 'Marcos Alonso':[88.5,0.5],
  'Oleksandr Zinchenko':[88.5,0.5], 'Kyle Walker':[93.5,1.0], 'Gary Neville':[90.5,1.0],
  'Branislav Ivanovic':[90.5,0.75], 'Trent Alexander-Arnold':[93.5,0.75], 'Pablo Zabaleta':[89.5,0.75],
  'Bacary Sagna':[89,0.75], 'Kieran Trippier':[89,0.5], 'Lauren':[89.5,0.5], 'Lee Dixon':[90,1.0],
  'Steve Finnan':[88,0.5], 'Glen Johnson':[88.5,0.5], 'Seamus Coleman':[88.5,0.75], 'Antonio Valencia':[89.5,0.75],
  'Reece James':[91.5,0.25], 'Joao Cancelo':[92,0.25],

  // Centre-backs
  'John Terry':[95,1.5], 'Rio Ferdinand':[95,1.5], 'Nemanja Vidic':[94.5,1.0], 'Virgil van Dijk':[96,0.5],
  'Vincent Kompany':[94,1.0], 'Sol Campbell':[93.5,1.0], 'Jamie Carragher':[90,1.25], 'Ricardo Carvalho':[92.5,0.75],
  'Ledley King':[91,0.25], 'Kolo Toure':[89.5,0.75], 'Jaap Stam':[94,0.5], 'William Gallas':[90,0.75],
  'Sami Hyypia':[90.5,1.0], 'Martin Keown':[90,0.75], 'Toby Alderweireld':[91,0.75], 'Jan Vertonghen':[90.5,0.75],
  'Ruben Dias':[93,0.5], 'Gary Cahill':[89.5,0.75], 'Tony Adams':[94.5,1.0], 'Steve Bruce':[89.5,0.75],
  'Gary Pallister':[90.5,0.75], 'Laurent Koscielny':[90.5,0.5], 'Per Mertesacker':[89,0.5], 'Daniel Agger':[89.5,0.25],
  'Aymeric Laporte':[90.5,0.5], 'John Stones':[91.5,0.75], 'Gabriel Magalhaes':[92,0.5], 'William Saliba':[93,0.5],
  'Lisandro Martinez':[88.5,0.25], 'Rafael Varane':[89,0.25], 'Steve Bould':[90,0.75],

  // Defensive / central midfielders
  'Claude Makelele':[93.5,0.5], "N'Golo Kante":[94.5,0.5], 'Rodri':[95.5,0.5], 'Michael Carrick':[91.5,1.0],
  'Gilberto Silva':[90.5,0.75], 'Javier Mascherano':[91.5,0.5], 'Fernandinho':[91.5,1.0], 'Declan Rice':[92.5,0.5],
  'Steven Gerrard':[96,1.0], 'Frank Lampard':[95,1.5], 'Paul Scholes':[94.5,1.5], 'Patrick Vieira':[95,1.0],
  'Yaya Toure':[95,0.5], 'Cesc Fabregas':[93.5,1.0], 'David Silva':[93.5,1.0], 'Kevin De Bruyne':[95,1.5],
  'Roy Keane':[94.5,1.0], 'Xabi Alonso':[92.5,0.5], 'Luka Modric':[90,0.5], 'Mousa Dembele':[89.5,0.5],
  'Gareth Barry':[88.5,1.25], 'Mikel Arteta':[89,0.5], 'James Milner':[88.5,1.25], 'Tim Cahill':[89,0.75],
  'Michael Essien':[92.5,0.5], 'Jordan Henderson':[89,1.0], 'Bruno Fernandes':[92.5,0.75], 'Martin Odegaard':[92.5,0.5],
  'Juan Mata':[91.5,0.5], 'Mesut Ozil':[91.5,0.5], 'Paul Ince':[90.5,0.75], 'Emmanuel Petit':[90,0.5],
  'Ray Parlour':[88.5,0.75], 'Owen Hargreaves':[88.5,0.25], 'Scott Parker':[88.5,0.5], 'Adam Lallana':[88.5,0.5],
  'Santi Cazorla':[91.5,0.5], 'Jack Wilshere':[88.5,0.25], 'Aaron Ramsey':[90,0.5], 'Tomas Rosicky':[88.5,0.25],
  'Samir Nasri':[89.5,0.5], 'Georginio Wijnaldum':[89,0.75], 'Ramires':[88.5,0.5], 'Nemanja Matic':[89.5,0.75],
  'Jorginho':[89.5,0.5], 'Ilkay Gundogan':[92.5,1.0], 'Bernardo Silva':[93.5,1.0], 'Fabinho':[90.5,0.5],
  'Thiago Alcantara':[89.5,0.25], 'Casemiro':[87.5,0.25], 'Christian Eriksen':[91.5,0.75], 'Dele Alli':[89.5,0.25],
  'James Maddison':[89.5,0.5], 'Gary Speed':[89.5,1.0], 'Matt Le Tissier':[92.5,0.75], 'Juninho Paulista':[89.5,0.25],
  'Jay-Jay Okocha':[89.5,0.25], 'Youri Tielemans':[88.5,0.5], 'Douglas Luiz':[88.5,0.25], 'Moises Caicedo':[91.5,0.25],
  'Enzo Fernandez':[90,0.25],

  // Wide players / attacking mids
  'Ryan Giggs':[93,2.0], 'Gareth Bale':[96,0.5], 'Eden Hazard':[96,0.5], 'Robert Pires':[91,1.0],
  'Sadio Mane':[94,1.0], 'Son Heung-min':[93.5,1.0], 'Raheem Sterling':[92,1.0], 'Damien Duff':[89.5,0.5],
  'Nani':[89.5,0.5], 'Marc Overmars':[91,0.5], 'David Ginola':[90.5,0.5], 'Steve McManaman':[90,0.75],
  'Ashley Young':[88.5,0.75], 'Florent Malouda':[88.5,0.5], 'Joe Cole':[89.5,0.5], 'Arjen Robben':[90,0.25],
  'Alexis Sanchez':[93.5,0.5], 'Leroy Sane':[90.5,0.25], 'Raphinha':[88.5,0.25], 'Jack Grealish':[89,0.25],
  'Luis Diaz':[90,0.5], 'Mohamed Salah':[97,1.5], 'Cristiano Ronaldo':[98,0.5], 'David Beckham':[93,1.0],
  'Riyad Mahrez':[93,1.0], 'Freddie Ljungberg':[89.5,0.75], 'Bukayo Saka':[93.5,0.75], 'Theo Walcott':[88,0.5],
  'Andrei Kanchelskis':[89,0.5], 'Willian':[88.5,0.75], 'Pedro':[88.5,0.5], 'Jarrod Bowen':[89.5,0.5],
  'Cole Palmer':[93,0.5],

  // Forwards
  'Thierry Henry':[98,1.5], 'Sergio Aguero':[95,1.5], 'Wayne Rooney':[96,1.5], 'Harry Kane':[96,1.0],
  'Didier Drogba':[94,1.0], 'Alan Shearer':[95,1.5], 'Ruud van Nistelrooy':[94,0.5], 'Robin van Persie':[94.5,0.5],
  'Luis Suarez':[97,0.5], 'Erling Haaland':[95.5,0.5], 'Fernando Torres':[94,0.5], 'Andy Cole':[92.5,1.0],
  'Dwight Yorke':[91.5,0.5], 'Teddy Sheringham':[90.5,1.0], 'Dimitar Berbatov':[91,0.5], 'Jermain Defoe':[89.5,1.0],
  'Peter Crouch':[87.5,1.0], 'Jamie Vardy':[91.5,1.0], 'Carlos Tevez':[92,0.5], 'Nicolas Anelka':[90,0.75],
  'Jimmy Floyd Hasselbaink':[90.5,0.5], 'Olivier Giroud':[89,0.75], 'Romelu Lukaku':[90,0.5], 'Emmanuel Adebayor':[89.5,0.5],
  'Robbie Keane':[90,1.0], 'Eric Cantona':[94,0.75], 'Dennis Bergkamp':[93.5,1.0], 'Ian Wright':[93,1.0],
  'Les Ferdinand':[90.5,0.75], 'Gianfranco Zola':[92.5,0.5], 'Kevin Phillips':[89.5,0.25], 'Michael Owen':[93.5,0.5],
  'Robbie Fowler':[92.5,0.75], 'Paolo Di Canio':[89.5,0.5], 'Louis Saha':[88.5,0.25], 'Edin Dzeko':[89,0.5],
  'Mario Balotelli':[88.5,0.25], 'Javier Hernandez':[88.5,0.5], 'Diego Costa':[91,0.5], 'Pierre-Emerick Aubameyang':[90,0.25],
  'Marcus Rashford':[89.5,0.5], 'Ivan Toney':[89,0.25], 'Alexander Isak':[92,0.5]
};


// Pack-specific hidden quality versions. Current packs represent 2026/27 level only.
// All-Time World represents career peak plus a small sustained-excellence lift, following the same philosophy as All-Time Prem.
const V11_CURRENT_PREM_QUALITY = {
  "Alisson": 92,
  "Emiliano Martinez": 91,
  "Jordan Pickford": 89,
  "David Raya": 90,
  "Bart Verbruggen": 87,
  "Andrew Robertson": 84,
  "Reece James": 88,
  "Virgil van Dijk": 91,
  "Ruben Dias": 92,
  "Gabriel Magalhaes": 92,
  "William Saliba": 94,
  "Lisandro Martinez": 86,
  "Jurrien Timber": 89,
  "Ben White": 87,
  "Riccardo Calafiori": 87,
  "Piero Hincapie": 87,
  "Ezri Konsa": 88,
  "Ian Maatsen": 87,
  "Antonee Robinson": 88,
  "Jarrad Branthwaite": 87,
  "Declan Rice": 94,
  "Bruno Fernandes": 92,
  "Martin Odegaard": 91,
  "Moises Caicedo": 92,
  "Enzo Fernandez": 91,
  "Martin Zubimendi": 91,
  "Bruno Guimaraes": 92,
  "Mikel Merino": 87,
  "Eberechi Eze": 91,
  "Morgan Rogers": 91,
  "Adam Wharton": 87,
  "Quinten Timber": 87,
  "Gustavo Hamer": 86,
  "Hugo Larsson": 86,
  "Emile Smith Rowe": 85,
  "Alex Iwobi": 84,
  "Bukayo Saka": 95,
  "Cole Palmer": 95,
  "Estevao": 93,
  "Noni Madueke": 87,
  "Pedro Neto": 88,
  "Jamie Bynoe-Gittens": 87,
  "Kaoru Mitoma": 87,
  "Alejandro Garnacho": 86,
  "Brennan Johnson": 86,
  "Jack Grealish": 85,
  "Christos Tzolis": 86,
  "Erling Haaland": 97,
  "Alexander Isak": 93,
  "Viktor Gyokeres": 92,
  "Joao Pedro": 91,
  "Kai Havertz": 87,
  "Jean-Philippe Mateta": 87,
  "Jorgen Strand Larsen": 86,
  "Evanilson": 86,
  "Nicolas Jackson": 85,
  "Tammy Abraham": 85,
  "Pascal Gross": 85,
  "Georginio Rutter": 86,
  "Evan Ferguson": 82,
  "Malo Gusto": 86,
  "Wesley Fofana": 85,
  "Levi Colwill": 86,
  "Jorrel Hato": 87,
  "Romeo Lavia": 86
};

const V12_NEW_CURRENT_PREM_NAMES = new Set(["Antonio Silva", "Ayyoub Bouaddi", "Bazoumana Toure", "Christian Norgaard", "El Hadji Malick Diouf", "Eli Junior Kroupi", "Geovany Quenda", "Gonzalo Garcia", "Jeremy Jacquet", "Joao Gomes", "Johan Manzambi", "Luka Vuskovic", "Malick Fofana", "Mamadou Sangare", "Marco Palestra", "Mateus Fernandes", "Matias Fernandez-Pardo", "Max Dowman", "Nico O'Reilly", "Rayan", "Rio Ngumoha", "Ronald Araujo", "Shea Charles", "Tarik Muharemovic", "Thomas Meunier", "Victor Munoz"]);
const CURRENT_PREM_QUALITY = {
  "Aaron Hickey": 80,
  "Aaron Wan-Bissaka": 85,
  "Abdukodir Khusanov": 86,
  "Abdul Fatawu": 83,
  "Abdulkadir Omur": 75,
  "Adam Smith": 75,
  "Adam Wharton": 89,
  "Adrien Truffert": 89,
  "Ainsley Maitland-Niles": 81,
  "Alejandro Garnacho": 83,
  "Alex Iwobi": 86,
  "Alex Palmer": 77,
  "Alex Scott": 87,
  "Alexander Isak": 94,
  "Alexis Mac Allister": 92,
  "Alisson": 92,
  "Amad Diallo": 86,
  "Amadou Onana": 86,
  "Amar Dedic": 83,
  "Amine Adli": 82,
  "Andrew Robertson": 84,
  "Andrey Santos": 84,
  "Anthony Elanga": 85,
  "Antoine Semenyo": 94,
  "Anton Stach": 88,
  "Antonee Robinson": 87,
  "Antonin Kinsky": 81,
  "Antonio Silva": 86,
  "Ao Tanaka": 82,
  "Arnaud Kalimuendo": 82,
  "Axel Disasi": 78,
  "Ayyoub Bouaddi": 86,
  "Azor Matusiwa": 82,
  "Bafode Diakite": 82,
  "Bart Verbruggen": 88,
  "Bazoumana Toure": 84,
  "Ben Chilwell": 78,
  "Ben Davies": 79,
  "Ben White": 87,
  "Benjamin Sesko": 87,
  "Bernd Leno": 84,
  "Bobby Thomas": 76,
  "Boubacar Kamara": 88,
  "Bradley Barcola": 92,
  "Brenden Aaronson": 81,
  "Brennan Johnson": 84,
  "Brian Brobbey": 86,
  "Brooke Norton-Cuffy": 81,
  "Bruno Fernandes": 95,
  "Bruno Guimaraes": 93,
  "Bryan Mbeumo": 91,
  "Bukayo Saka": 95,
  "Callum Hudson-Odoi": 85,
  "Callum Wilson": 82,
  "Calvin Bassey": 85,
  "Caoimhin Kelleher": 88,
  "Carl Rushworth": 79,
  "Carlos Alcaraz": 80,
  "Carlos Baleba": 86,
  "Cedric Kipre": 77,
  "Charalampos Kostoulas": 85,
  "Cheick Doucoure": 80,
  "Chemsdine Talbi": 81,
  "Chris Richards": 84,
  "Chris Rigg": 82,
  "Chris Wood": 82,
  "Christian Norgaard": 81,
  "Christian Walton": 74,
  "Christos Tzolis": 87,
  "Chuba Akpom": 81,
  "Cody Gakpo": 90,
  "Cole Palmer": 93,
  "Conor Bradley": 84,
  "Conor Gallagher": 82,
  "Cristhian Mosquera": 84,
  "Daichi Kamada": 82,
  "Daizen Maeda": 83,
  "Dan Ballard": 83,
  "Dan Bentley": 73,
  "Dan Burn": 83,
  "Dan Ndoye": 85,
  "Dango Ouattara": 85,
  "Daniel James": 81,
  "Daniel Munoz": 89,
  "Danny Welbeck": 86,
  "Dara O'Shea": 81,
  "Darnell Furlong": 79,
  "David Affengruber": 81,
  "David Brooks": 83,
  "David Raya": 94,
  "Dean Henderson": 87,
  "Declan Rice": 95,
  "Dejan Kulusevski": 88,
  "Destiny Udogie": 85,
  "Diego Gomez": 82,
  "Diogo Dalot": 86,
  "Djordje Petrovic": 85,
  "Dominic Calvert-Lewin": 87,
  "Dominic Solanke": 84,
  "Dominik Szoboszlai": 93,
  "Dwight McNeil": 82,
  "Eberechi Eze": 89,
  "Eddie Nketiah": 82,
  "El Hadji Malick Diouf": 85,
  "Eli Junior Kroupi": 86,
  "Elliot Anderson": 93,
  "Ellis Simms": 82,
  "Emile Smith Rowe": 83,
  "Emiliano Buendia": 84,
  "Emiliano Martinez": 88,
  "Emmanuel Emegha": 82,
  "Enzo Fernandez": 92,
  "Enzo Le Fee": 86,
  "Erling Haaland": 97,
  "Estevao": 88,
  "Ethan Ampadu": 85,
  "Ethan Pinnock": 83,
  "Evan Ferguson": 81,
  "Evanilson": 85,
  "Exequiel Palacios": 85,
  "Ezri Konsa": 91,
  "Fabian Schar": 83,
  "Fabio Carvalho": 79,
  "Federico Chiesa": 83,
  "Ferdi Kadioglu": 87,
  "Florentino Luis": 84,
  "Florian Wirtz": 90,
  "Frank Onyeka": 77,
  "Gabriel Gudmundsson": 82,
  "Gabriel Magalhaes": 93,
  "Georginio Rutter": 84,
  "Geovany Quenda": 84,
  "Geronimo Rulli": 81,
  "Gianluigi Donnarumma": 92,
  "Giorgi Mamardashvili": 85,
  "Giovanni Leoni": 79,
  "Gonzalo Garcia": 84,
  "Granit Xhaka": 88,
  "Gustavo Hamer": 83,
  "Habib Diarra": 84,
  "Haji Wright": 83,
  "Harry Maguire": 83,
  "Harry Wilson": 87,
  "Harvey Barnes": 86,
  "Hayden Hackney": 85,
  "Hidemasa Morita": 82,
  "Hugo Ekitike": 91,
  "Hugo Larsson": 84,
  "Ian Maatsen": 85,
  "Ibrahim Sangare": 82,
  "Igor Jesus": 83,
  "Igor Thiago": 92,
  "Ilia Gruev": 78,
  "Iliman Ndiaye": 88,
  "Ismaila Sarr": 86,
  "Issa Diop": 81,
  "Jack Butland": 80,
  "Jack Clarke": 78,
  "Jack Grealish": 85,
  "Jack Rudoni": 82,
  "Jacob Greaves": 80,
  "Jacob Murphy": 83,
  "Jacob Ramsey": 82,
  "Jaden Philogene": 80,
  "Jaka Bijol": 85,
  "Jake O'Brien": 82,
  "James Garner": 88,
  "James Hill": 79,
  "James Justin": 83,
  "James Maddison": 87,
  "James McAtee": 82,
  "James Tarkowski": 88,
  "James Trafford": 85,
  "Jamie Bynoe-Gittens": 84,
  "Jan Paul van Hecke": 89,
  "Jarrad Branthwaite": 88,
  "Jason Steele": 76,
  "Jay Dasilva": 75,
  "Jayden Bogle": 83,
  "Jean-Philippe Mateta": 86,
  "Jefferson Lerma": 81,
  "Jeremie Frimpong": 84,
  "Jeremy Doku": 93,
  "Jeremy Jacquet": 88,
  "Joachim Andersen": 85,
  "Joao Gomes": 85,
  "Joao Pedro": 94,
  "Joe Gelhardt": 78,
  "Joe Gomez": 83,
  "Joe Rodon": 83,
  "Joe Willock": 81,
  "Joelinton": 87,
  "Johan Manzambi": 85,
  "John Egan": 76,
  "John McGinn": 87,
  "Jordan Henderson": 81,
  "Jordan Pickford": 89,
  "Jorgen Strand Larsen": 83,
  "Jorrel Hato": 85,
  "Joshua Zirkzee": 83,
  "Josko Gvardiol": 92,
  "Julio Enciso": 81,
  "Jurrien Timber": 93,
  "Justin Kluivert": 85,
  "Kai Havertz": 89,
  "Kaoru Mitoma": 87,
  "Keane Lewis-Potter": 81,
  "Kenny Tete": 85,
  "Kepa Arrizabalaga": 82,
  "Kevin": 83,
  "Kevin Danso": 84,
  "Kevin Schade": 86,
  "Kiernan Dewsbury-Hall": 85,
  "Kobbie Mainoo": 86,
  "Konstantinos Tzolakis": 82,
  "Kristoffer Ajer": 82,
  "Leif Davis": 82,
  "Leny Yoro": 85,
  "Leon Goretzka": 85,
  "Levi Colwill": 88,
  "Lewis Cook": 85,
  "Lewis Dunk": 84,
  "Lewis Hall": 89,
  "Liam Delap": 83,
  "Lisandro Martinez": 87,
  "Loum Tchaouna": 80,
  "Luca Netz": 80,
  "Lucas Bergvall": 84,
  "Lucas Gourna-Douath": 79,
  "Luka Vuskovic": 86,
  "Lukas Nmecha": 82,
  "Luke Shaw": 84,
  "Luke Woolfenden": 75,
  "Malick Fofana": 85,
  "Malick Thiaw": 89,
  "Malo Gusto": 85,
  "Mamadou Sangare": 85,
  "Manuel Ugarte": 79,
  "Marc Guehi": 92,
  "Marco Bizot": 78,
  "Marco Palestra": 85,
  "Marcos Senesi": 87,
  "Marcus Rashford": 85,
  "Marcus Tavernier": 87,
  "Martin Odegaard": 91,
  "Martin Zubimendi": 88,
  "Mason Mount": 82,
  "Mateo Kovacic": 85,
  "Mateus Fernandes": 86,
  "Matheus Cunha": 89,
  "Matheus Nunes": 87,
  "Mathias Jensen": 84,
  "Matias Fernandez-Pardo": 84,
  "Mats Wieffer": 83,
  "Matt Grimes": 80,
  "Matt O'Riley": 83,
  "Matt Targett": 77,
  "Matteo Ruggeri": 83,
  "Matthijs de Ligt": 86,
  "Matty Cash": 84,
  "Matz Sels": 87,
  "Max Aarons": 76,
  "Max Dowman": 84,
  "Maxence Lacroix": 87,
  "Maxim De Cuyper": 84,
  "Merlin Rohl": 81,
  "Michael Kayode": 86,
  "Michael Keane": 81,
  "Michael Zetterer": 79,
  "Michele Di Gregorio": 85,
  "Micky van de Ven": 89,
  "Mike Penders": 79,
  "Mikel Merino": 87,
  "Mikkel Damsgaard": 86,
  "Milan van Ewijk": 81,
  "Milos Kerkez": 86,
  "Mohamed Belloumi": 81,
  "Mohamed-Ali Cho": 80,
  "Mohammed Kudus": 88,
  "Moises Caicedo": 93,
  "Morgan Gibbs-White": 90,
  "Morgan Rogers": 92,
  "Murillo": 87,
  "Mykhailo Mudryk": 77,
  "Myles Lewis-Skelly": 86,
  "Nathan Collins": 86,
  "Neco Williams": 86,
  "Nick Pope": 84,
  "Nico Elvedi": 81,
  "Nico O'Reilly": 89,
  "Nicolas Dominguez": 82,
  "Nicolas Gonzalez": 85,
  "Nicolas Jackson": 85,
  "Nikola Milenkovic": 86,
  "Noah Okafor": 82,
  "Noah Sadiki": 83,
  "Noni Madueke": 87,
  "Nordi Mukiele": 86,
  "Noussair Mazraoui": 85,
  "Ola Aina": 86,
  "Oliver McBurnie": 80,
  "Olivier Boscagli": 82,
  "Omar Alderete": 82,
  "Omar Marmoush": 87,
  "Oscar Bobb": 83,
  "Oscar Mingueza": 84,
  "Ousmane Diomande": 86,
  "Paddy McNair": 75,
  "Pascal Gross": 88,
  "Pascal Struijk": 83,
  "Patrick Dorgu": 85,
  "Pau Torres": 85,
  "Pedro Neto": 87,
  "Pedro Porro": 89,
  "Phil Foden": 90,
  "Piero Hincapie": 86,
  "Quinten Timber": 86,
  "Rayan": 87,
  "Rayan Ait-Nouri": 86,
  "Rayan Cherki": 92,
  "Reece James": 92,
  "Reinildo": 83,
  "Riccardo Calafiori": 89,
  "Rico Henry": 82,
  "Rico Lewis": 84,
  "Rio Ngumoha": 85,
  "Robin Roefs": 86,
  "Rodrigo Bentancur": 85,
  "Rodrigo Muniz": 83,
  "Romaine Mundle": 78,
  "Romeo Lavia": 85,
  "Ronald Araujo": 86,
  "Ross Barkley": 81,
  "Ruben Dias": 91,
  "Ryan Christie": 83,
  "Ryan Giles": 76,
  "Ryan Gravenberch": 90,
  "Sander Berge": 83,
  "Sandro Tonali": 89,
  "Sasa Lukic": 81,
  "Savio": 86,
  "Sean Longstaff": 79,
  "Senne Lammens": 88,
  "Sepp van den Berg": 83,
  "Shea Charles": 82,
  "Stefanos Tzimas": 80,
  "Sven Botman": 85,
  "Taiwo Awoniyi": 80,
  "Takehiro Tomiyasu": 82,
  "Tammy Abraham": 83,
  "Tarik Muharemovic": 84,
  "Tatsuhiro Sakamoto": 79,
  "Taylor Harwood-Bellis": 80,
  "Thierno Barry": 84,
  "Thomas Meunier": 81,
  "Tim Iroegbunam": 80,
  "Timothy Castagne": 85,
  "Tino Livramento": 88,
  "Tom Cairney": 77,
  "Tosin Adarabioyo": 82,
  "Trai Hume": 83,
  "Tyler Adams": 84,
  "Tyrick Mitchell": 86,
  "Tyrone Mings": 81,
  "Valentin Barco": 82,
  "Victor Lindelof": 78,
  "Victor Munoz": 84,
  "Victor Torp": 76,
  "Viktor Gyokeres": 87,
  "Virgil van Dijk": 94,
  "Vitalii Mykolenko": 83,
  "Vitaly Janelt": 83,
  "Walter Benitez": 80,
  "Wataru Endo": 80,
  "Wesley Fofana": 85,
  "William Osula": 85,
  "William Saliba": 95,
  "Wilson Isidor": 83,
  "Xaver Schlager": 83,
  "Xavi Simons": 87,
  "Yankuba Minteh": 86,
  "Yasin Ayari": 85,
  "Yeremy Pino": 84,
  "Yoane Wissa": 87,
  "Youri Tielemans": 87,
  "Zion Suzuki": 84
};
const CURRENT_WORLD_QUALITY = {
  "Gianluigi Donnarumma": 94,
  "Thibaut Courtois": 94,
  "Alisson": 92,
  "Ederson": 90,
  "Mike Maignan": 91,
  "Jan Oblak": 90,
  "Manuel Neuer": 90,
  "Emiliano Martinez": 91,
  "Virgil van Dijk": 91,
  "William Saliba": 94,
  "Ruben Dias": 92,
  "Gabriel Magalhaes": 92,
  "Alessandro Bastoni": 93,
  "Antonio Rudiger": 91,
  "Pau Cubarsi": 91,
  "Ronald Araujo": 90,
  "Eder Militao": 91,
  "Cristian Romero": 91,
  "Jules Kounde": 92,
  "Achraf Hakimi": 95,
  "Nuno Mendes": 94,
  "Theo Hernandez": 91,
  "Alphonso Davies": 92,
  "Trent Alexander-Arnold": 91,
  "Alejandro Grimaldo": 90,
  "Rodri": 97,
  "Jude Bellingham": 96,
  "Pedri": 95,
  "Vitinha": 95,
  "Declan Rice": 94,
  "Federico Valverde": 94,
  "Joshua Kimmich": 93,
  "Frenkie de Jong": 93,
  "Joao Neves": 93,
  "Nicolò Barella": 93,
  "Aurelien Tchouameni": 92,
  "Eduardo Camavinga": 91,
  "Martin Zubimendi": 91,
  "Bruno Guimaraes": 92,
  "Moises Caicedo": 92,
  "Kevin De Bruyne": 90,
  "Bruno Fernandes": 92,
  "Martin Odegaard": 91,
  "Hakan Calhanoglu": 91,
  "Bernardo Silva": 91,
  "Warren Zaire-Emery": 91,
  "Kylian Mbappe": 98,
  "Lamine Yamal": 97,
  "Erling Haaland": 97,
  "Harry Kane": 96,
  "Ousmane Dembele": 96,
  "Vinicius Junior": 95,
  "Jamal Musiala": 95,
  "Raphinha": 94,
  "Cole Palmer": 95,
  "Bukayo Saka": 95,
  "Michael Olise": 93,
  "Khvicha Kvaratskhelia": 93,
  "Desire Doue": 93,
  "Rafael Leao": 92,
  "Nico Williams": 92,
  "Lautaro Martinez": 94,
  "Julian Alvarez": 94,
  "Victor Osimhen": 93,
  "Alexander Isak": 93,
  "Viktor Gyokeres": 92,
  "Karim Benzema": 89,
  "Antoine Griezmann": 89,
  "Lionel Messi": 94,
  "Cristiano Ronaldo": 84,
  "Mohamed Salah": 90,
  "Sadio Mane": 86,
  "Son Heung-min": 86,
  "Riyad Mahrez": 85,
  "Luis Suarez": 82,
  "Neymar": 82,
  "Robert Lewandowski": 88,
  "Estevao": 93,
  "Morgan Rogers": 91,
  "Eberechi Eze": 91,
  "Kenan Yildiz": 92,
  "Arda Guler": 92,
  "Joao Pedro": 91,
  "Florian Wirtz": 94
};
const ALL_TIME_WORLD_QUALITY = {
  "Lionel Messi": 99,
  "Cristiano Ronaldo": 99,
  "Pele": 99,
  "Diego Maradona": 99,
  "Johan Cruyff": 98.5,
  "Ronaldo Nazario": 98.5,
  "Alfredo Di Stefano": 98,
  "Franz Beckenbauer": 98,
  "Zinedine Zidane": 98,
  "Ferenc Puskas": 98,
  "Eusebio": 97.5,
  "Gerd Muller": 97.5,
  "Michel Platini": 97,
  "Ronaldinho": 97.5,
  "Marco van Basten": 97,
  "George Best": 97,
  "Garrincha": 97,
  "Zico": 96.5,
  "Bobby Charlton": 96.5,
  "Ruud Gullit": 96.5,
  "Romario": 96.5,
  "Lev Yashin": 98,
  "Gianluigi Buffon": 97,
  "Iker Casillas": 96,
  "Manuel Neuer": 97,
  "Dino Zoff": 96,
  "Peter Schmeichel": 96.5,
  "Petr Cech": 96,
  "Oliver Kahn": 96,
  "Gordon Banks": 96,
  "Edwin van der Sar": 95,
  "Paolo Maldini": 98,
  "Franco Baresi": 97.5,
  "Bobby Moore": 97,
  "Alessandro Nesta": 96.5,
  "Fabio Cannavaro": 96.5,
  "Sergio Ramos": 97,
  "Cafu": 96.5,
  "Dani Alves": 96.5,
  "Philipp Lahm": 96.5,
  "Roberto Carlos": 96.5,
  "Carlos Alberto": 96,
  "Javier Zanetti": 95.5,
  "Lilian Thuram": 95.5,
  "Carles Puyol": 95.5,
  "Gaetano Scirea": 96,
  "Ronald Koeman": 95.5,
  "Marcel Desailly": 95,
  "Ashley Cole": 95.5,
  "Virgil van Dijk": 96.5,
  "John Terry": 96,
  "Rio Ferdinand": 96,
  "Nemanja Vidic": 95.5,
  "Lothar Matthaus": 97,
  "Xavi": 97.5,
  "Andres Iniesta": 97.5,
  "Andrea Pirlo": 96,
  "Toni Kroos": 96,
  "Frank Rijkaard": 96,
  "Clarence Seedorf": 95,
  "Pavel Nedved": 95,
  "Kaka": 96,
  "Luis Figo": 96,
  "Rivaldo": 96,
  "Michael Laudrup": 96,
  "Socrates": 95,
  "Didi": 95,
  "Rivelino": 95,
  "Gerson": 94.5,
  "Falcao (Brazil)": 95,
  "Fernando Redondo": 94.5,
  "Juan Roman Riquelme": 94.5,
  "Bastian Schweinsteiger": 95,
  "Michael Ballack": 94.5,
  "Johan Neeskens": 95,
  "Patrick Vieira": 96,
  "Steven Gerrard": 97,
  "Frank Lampard": 96.5,
  "Paul Scholes": 96,
  "Kevin De Bruyne": 96.5,
  "Rodri": 96.5,
  "Luka Modric": 97,
  "Thierry Henry": 98,
  "Luis Suarez": 97.5,
  "Wayne Rooney": 97,
  "Mohamed Salah": 98,
  "Sergio Aguero": 96.5,
  "Harry Kane": 96.5,
  "Alan Shearer": 96,
  "Didier Drogba": 95,
  "Eric Cantona": 95,
  "Dennis Bergkamp": 95.5,
  "Gareth Bale": 96.5,
  "Eden Hazard": 96.5,
  "Ryan Giggs": 95,
  "Sadio Mane": 95,
  "Neymar": 97,
  "Kylian Mbappe": 98,
  "Robert Lewandowski": 97,
  "Karim Benzema": 97,
  "Zlatan Ibrahimovic": 96,
  "Samuel Eto'o": 96,
  "Andriy Shevchenko": 96,
  "Gabriel Batistuta": 95.5,
  "Raul": 95.5,
  "David Villa": 95,
  "Francesco Totti": 96,
  "Alessandro Del Piero": 95.5,
  "Roberto Baggio": 97,
  "George Weah": 96,
  "Hugo Sanchez": 95,
  "Diego Forlan": 94,
  "Edinson Cavani": 94,
  "Angel Di Maria": 94.5,
  "Thomas Muller": 95,
  "Miroslav Klose": 94,
  "Karl-Heinz Rummenigge": 96,
  "Giuseppe Meazza": 97,
  "Kenny Dalglish": 96,
  "Denis Law": 95.5,
  "Jimmy Greaves": 95.5,
  "Ian Rush": 95,
  "Oleg Blokhin": 95,
  "Hristo Stoichkov": 95.5,
  "Henrik Larsson": 93.5,
  "Lamine Yamal": 96,
  "Jude Bellingham": 95.5,
  "Pedri": 95,
  "Vinicius Junior": 95,
  "Erling Haaland": 96,
  "Ousmane Dembele": 94.5,
  "Luka Modric": 97,
  "Casemiro": 95.5,
  "Raphael Varane": 95,
  "Thibaut Courtois": 95,
  "Arjen Robben": 96,
  "Javier Mascherano": 94.5,
  "Xabi Alonso": 95,
  "Thiago Alcantara": 94.5,
  "Mesut Ozil": 94.5,
  "Gerard Pique": 95.5,
  "Pepe": 94.5,
  "Angel Di Maria": 94.5,
  "Cesc Fabregas": 94.5,
  "Alexis Sanchez": 94,
  "Joao Cancelo": 92.5,
  "Ederson": 94,
  "Alisson": 95.5,
  "N'Golo Kante": 95,
  "Yaya Toure": 95.5,
  "David Silva": 94.5,
  "Bernardo Silva": 94,
  "Ilkay Gundogan": 93.5,
  "Michael Essien": 93.5
};

const PACK_TIER_DEFAULTS = {
  all_time_prem: {1:[91.5,0.5],2:[87.0,0.5],3:[82.0,0.25],4:[77.0,0.25]},
  current_prem: {1:[90.5,0],2:[84.5,0],3:[77.5,0],4:[70.5,0]},
  current_world: {1:[91.5,0],2:[85.0,0],3:[78.5,0],4:[72.0,0]},
  all_time_world: {1:[93.0,0.75],2:[87.0,0.5],3:[81.0,0.25],4:[76.0,0.25]}
};

const ARCHETYPES = {
  stopper_cb:{role:[0.80,0.18,0.02], traits:[94,45,20,18,8,38]},
  ball_playing_cb:{role:[0.72,0.26,0.02], traits:[87,82,46,20,10,42]},
  covering_cb:{role:[0.76,0.22,0.02], traits:[90,65,30,18,12,66]},
  defensive_fb:{role:[0.68,0.26,0.06], traits:[88,58,32,22,68,58]},
  balanced_fb:{role:[0.58,0.30,0.12], traits:[80,70,48,30,84,72]},
  attacking_fb:{role:[0.46,0.34,0.20], traits:[68,78,62,42,94,84]},
  creative_fullback:{role:[0.40,0.40,0.20], traits:[62,88,88,40,94,72]},
  destroyer_dm:{role:[0.58,0.39,0.03], traits:[97,58,28,20,15,48]},
  anchor_dm:{role:[0.54,0.43,0.03], traits:[94,70,38,22,14,40]},
  deep_playmaker:{role:[0.34,0.61,0.05], traits:[72,95,66,30,20,42]},
  box_to_box:{role:[0.28,0.55,0.17], traits:[72,82,68,62,38,76]},
  controller_cm:{role:[0.20,0.68,0.12], traits:[56,94,84,44,35,50]},
  attacking_8:{role:[0.13,0.55,0.32], traits:[42,84,82,82,42,72]},
  creator_10:{role:[0.06,0.44,0.50], traits:[24,78,98,66,50,58]},
  scorer_10:{role:[0.07,0.40,0.53], traits:[28,76,82,92,42,72]},
  wide_mid:{role:[0.18,0.49,0.33], traits:[50,72,72,52,94,70]},
  touchline_winger:{role:[0.07,0.30,0.63], traits:[22,68,76,66,99,86]},
  inside_forward:{role:[0.06,0.24,0.70], traits:[20,66,72,94,66,92]},
  wide_creator:{role:[0.07,0.36,0.57], traits:[22,76,96,70,88,68]},
  poacher:{role:[0.02,0.08,0.90], traits:[12,38,32,99,16,88]},
  complete_forward:{role:[0.05,0.18,0.77], traits:[24,68,78,94,42,84]},
  target_forward:{role:[0.09,0.15,0.76], traits:[36,48,58,90,20,66]},
  second_striker:{role:[0.04,0.29,0.67], traits:[20,70,88,86,42,70]},
  pressing_forward:{role:[0.10,0.20,0.70], traits:[42,58,58,88,38,94]},
  goalkeeper_outfield:{role:[0.25,0.40,0.35], traits:[34,22,18,15,10,20]}
};

// protection, progression, creativity, goalThreat, width, directness
const TRAIT_NAMES=['protection','progression','creativity','goalThreat','width','directness'];

const ARCHETYPE_OVERRIDE = {
  // Keepers are handled separately below.
  'Ashley Cole':'balanced_fb','Patrice Evra':'attacking_fb','Andrew Robertson':'attacking_fb','Leighton Baines':'attacking_fb',
  'Denis Irwin':'balanced_fb','Kyle Walker':'balanced_fb','Gary Neville':'defensive_fb','Trent Alexander-Arnold':'creative_fullback',
  'Reece James':'attacking_fb','Joao Cancelo':'creative_fullback','Branislav Ivanovic':'defensive_fb','Antonio Valencia':'attacking_fb',
  'John Terry':'stopper_cb','Rio Ferdinand':'ball_playing_cb','Nemanja Vidic':'stopper_cb','Virgil van Dijk':'ball_playing_cb',
  'Vincent Kompany':'ball_playing_cb','Sol Campbell':'covering_cb','Ricardo Carvalho':'covering_cb','Jaap Stam':'covering_cb',
  'Tony Adams':'stopper_cb','Ruben Dias':'stopper_cb','John Stones':'ball_playing_cb','William Saliba':'ball_playing_cb',
  'Aymeric Laporte':'ball_playing_cb','Daniel Agger':'ball_playing_cb','Ledley King':'ball_playing_cb',
  'Claude Makelele':'destroyer_dm',"N'Golo Kante":'destroyer_dm','Rodri':'deep_playmaker','Michael Carrick':'deep_playmaker',
  'Gilberto Silva':'anchor_dm','Javier Mascherano':'destroyer_dm','Fernandinho':'anchor_dm','Declan Rice':'box_to_box',
  'Steven Gerrard':'box_to_box','Frank Lampard':'attacking_8','Paul Scholes':'controller_cm','Patrick Vieira':'box_to_box',
  'Yaya Toure':'attacking_8','Cesc Fabregas':'controller_cm','David Silva':'creator_10','Kevin De Bruyne':'attacking_8',
  'Roy Keane':'box_to_box','Xabi Alonso':'deep_playmaker','Luka Modric':'controller_cm','Mousa Dembele':'controller_cm',
  'Michael Essien':'box_to_box','Bruno Fernandes':'scorer_10','Martin Odegaard':'creator_10','Juan Mata':'creator_10',
  'Mesut Ozil':'creator_10','Santi Cazorla':'controller_cm','Ilkay Gundogan':'attacking_8','Bernardo Silva':'controller_cm',
  'Thiago Alcantara':'controller_cm','Casemiro':'destroyer_dm','Christian Eriksen':'creator_10','Dele Alli':'scorer_10',
  'Matt Le Tissier':'scorer_10','Jay-Jay Okocha':'creator_10','Moises Caicedo':'destroyer_dm','Enzo Fernandez':'controller_cm',
  'Fabinho':'anchor_dm','Nemanja Matic':'anchor_dm','Jorginho':'deep_playmaker','James Milner':'box_to_box',
  'Ryan Giggs':'touchline_winger','Gareth Bale':'inside_forward','Eden Hazard':'wide_creator','Robert Pires':'inside_forward',
  'Sadio Mane':'inside_forward','Son Heung-min':'inside_forward','Raheem Sterling':'inside_forward','Marc Overmars':'touchline_winger',
  'Arjen Robben':'inside_forward','Alexis Sanchez':'inside_forward','Leroy Sane':'touchline_winger','Raphinha':'touchline_winger',
  'Luis Diaz':'inside_forward','Mohamed Salah':'inside_forward','Cristiano Ronaldo':'inside_forward','David Beckham':'wide_creator',
  'Riyad Mahrez':'wide_creator','Bukayo Saka':'wide_creator','Cole Palmer':'creator_10','Nani':'touchline_winger',
  'Thierry Henry':'complete_forward','Sergio Aguero':'complete_forward','Wayne Rooney':'complete_forward','Harry Kane':'complete_forward',
  'Didier Drogba':'target_forward','Alan Shearer':'complete_forward','Ruud van Nistelrooy':'poacher','Robin van Persie':'complete_forward',
  'Luis Suarez':'complete_forward','Erling Haaland':'poacher','Fernando Torres':'poacher','Andy Cole':'poacher',
  'Dimitar Berbatov':'second_striker','Jamie Vardy':'poacher','Carlos Tevez':'pressing_forward','Eric Cantona':'second_striker',
  'Dennis Bergkamp':'second_striker','Ian Wright':'poacher','Gianfranco Zola':'second_striker','Michael Owen':'poacher',
  'Robbie Fowler':'poacher','Diego Costa':'target_forward','Pierre-Emerick Aubameyang':'poacher','Peter Crouch':'target_forward'
};


const GLOBAL_ARCHETYPE_EXTRA = {
  "Lionel Messi": "wide_creator",
  "Kylian Mbappe": "inside_forward",
  "Lamine Yamal": "wide_creator",
  "Ousmane Dembele": "wide_creator",
  "Vinicius Junior": "inside_forward",
  "Neymar": "wide_creator",
  "Ronaldinho": "wide_creator",
  "Luis Figo": "wide_creator",
  "Rivaldo": "inside_forward",
  "George Best": "inside_forward",
  "Garrincha": "touchline_winger",
  "Pele": "complete_forward",
  "Ronaldo Nazario": "complete_forward",
  "Ferenc Puskas": "inside_forward",
  "Alfredo Di Stefano": "second_striker",
  "Gerd Muller": "poacher",
  "Eusebio": "complete_forward",
  "Marco van Basten": "complete_forward",
  "Romario": "poacher",
  "Robert Lewandowski": "complete_forward",
  "Karim Benzema": "complete_forward",
  "Zlatan Ibrahimovic": "complete_forward",
  "Samuel Eto'o": "complete_forward",
  "Andriy Shevchenko": "complete_forward",
  "Gabriel Batistuta": "complete_forward",
  "Raul": "second_striker",
  "Francesco Totti": "creator_10",
  "Roberto Baggio": "creator_10",
  "George Weah": "complete_forward",
  "Johan Cruyff": "creator_10",
  "Diego Maradona": "creator_10",
  "Zinedine Zidane": "creator_10",
  "Michel Platini": "scorer_10",
  "Zico": "scorer_10",
  "Kaka": "scorer_10",
  "Michael Laudrup": "creator_10",
  "Juan Roman Riquelme": "creator_10",
  "Bobby Charlton": "attacking_8",
  "Lothar Matthaus": "box_to_box",
  "Xavi": "controller_cm",
  "Andres Iniesta": "controller_cm",
  "Andrea Pirlo": "deep_playmaker",
  "Toni Kroos": "controller_cm",
  "Clarence Seedorf": "box_to_box",
  "Frank Rijkaard": "anchor_dm",
  "Ruud Gullit": "box_to_box",
  "Bastian Schweinsteiger": "box_to_box",
  "Michael Ballack": "attacking_8",
  "Sergio Busquets": "anchor_dm",
  "Pedri": "controller_cm",
  "Jude Bellingham": "box_to_box",
  "Federico Valverde": "box_to_box",
  "Frenkie de Jong": "controller_cm",
  "Vitinha": "controller_cm",
  "Joshua Kimmich": "deep_playmaker",
  "Aurelien Tchouameni": "anchor_dm",
  "Joao Neves": "box_to_box",
  "Paolo Maldini": "covering_cb",
  "Franco Baresi": "ball_playing_cb",
  "Bobby Moore": "ball_playing_cb",
  "Alessandro Nesta": "covering_cb",
  "Fabio Cannavaro": "covering_cb",
  "Carles Puyol": "stopper_cb",
  "Gaetano Scirea": "ball_playing_cb",
  "Franz Beckenbauer": "ball_playing_cb",
  "Sergio Ramos": "stopper_cb",
  "Gerard Pique": "ball_playing_cb",
  "Alessandro Bastoni": "ball_playing_cb",
  "Antonio Rudiger": "covering_cb",
  "Achraf Hakimi": "attacking_fb",
  "Nuno Mendes": "attacking_fb",
  "Theo Hernandez": "attacking_fb",
  "Alphonso Davies": "attacking_fb",
  "Philipp Lahm": "balanced_fb",
  "Cafu": "attacking_fb",
  "Dani Alves": "creative_fullback",
  "Roberto Carlos": "attacking_fb",
  "Javier Zanetti": "balanced_fb"
};
// v12 global player-style corrections. Styles apply consistently across every pack for shared players.
const V12_GLOBAL_ARCHETYPE_OVERRIDE = {
  "Aaron Hickey": "balanced_fb",
  "Aaron Wan-Bissaka": "defensive_fb",
  "Abdukodir Khusanov": "covering_cb",
  "Abdul Fatawu": "inside_forward",
  "Abdulkadir Omur": "creator_10",
  "Adam Smith": "balanced_fb",
  "Adam Wharton": "deep_playmaker",
  "Adrien Truffert": "attacking_fb",
  "Ainsley Maitland-Niles": "balanced_fb",
  "Alejandro Garnacho": "inside_forward",
  "Alex Iwobi": "creator_10",
  "Alex Scott": "box_to_box",
  "Alexander Isak": "complete_forward",
  "Alexis Mac Allister": "controller_cm",
  "Amad Diallo": "wide_creator",
  "Amadou Onana": "anchor_dm",
  "Amar Dedic": "balanced_fb",
  "Amine Adli": "wide_creator",
  "Andrew Robertson": "attacking_fb",
  "Andrey Santos": "box_to_box",
  "Anthony Elanga": "touchline_winger",
  "Antoine Semenyo": "inside_forward",
  "Anton Stach": "box_to_box",
  "Antonee Robinson": "attacking_fb",
  "Antonio Silva": "ball_playing_cb",
  "Ao Tanaka": "box_to_box",
  "Arnaud Kalimuendo": "pressing_forward",
  "Axel Disasi": "stopper_cb",
  "Ayyoub Bouaddi": "deep_playmaker",
  "Azor Matusiwa": "destroyer_dm",
  "Bafode Diakite": "stopper_cb",
  "Bazoumana Toure": "touchline_winger",
  "Ben Chilwell": "balanced_fb",
  "Ben Davies": "ball_playing_cb",
  "Ben White": "balanced_fb",
  "Benjamin Sesko": "target_forward",
  "Bobby Thomas": "stopper_cb",
  "Boubacar Kamara": "anchor_dm",
  "Bradley Barcola": "inside_forward",
  "Brenden Aaronson": "attacking_8",
  "Brennan Johnson": "inside_forward",
  "Brian Brobbey": "target_forward",
  "Brooke Norton-Cuffy": "attacking_fb",
  "Bruno Fernandes": "creator_10",
  "Bruno Guimaraes": "box_to_box",
  "Bryan Mbeumo": "inside_forward",
  "Bukayo Saka": "wide_creator",
  "Callum Hudson-Odoi": "touchline_winger",
  "Callum Wilson": "poacher",
  "Calvin Bassey": "covering_cb",
  "Carlos Alcaraz": "attacking_8",
  "Carlos Baleba": "box_to_box",
  "Cedric Kipre": "stopper_cb",
  "Charalampos Kostoulas": "second_striker",
  "Cheick Doucoure": "destroyer_dm",
  "Chemsdine Talbi": "touchline_winger",
  "Chris Richards": "covering_cb",
  "Chris Rigg": "attacking_8",
  "Chris Wood": "target_forward",
  "Christian Norgaard": "anchor_dm",
  "Christos Tzolis": "inside_forward",
  "Chuba Akpom": "second_striker",
  "Cody Gakpo": "inside_forward",
  "Cole Palmer": "scorer_10",
  "Conor Bradley": "balanced_fb",
  "Conor Gallagher": "box_to_box",
  "Cristhian Mosquera": "covering_cb",
  "Daichi Kamada": "creator_10",
  "Daizen Maeda": "touchline_winger",
  "Dan Ballard": "stopper_cb",
  "Dan Burn": "defensive_fb",
  "Dan Ndoye": "touchline_winger",
  "Dango Ouattara": "touchline_winger",
  "Daniel James": "touchline_winger",
  "Daniel Munoz": "attacking_fb",
  "Danny Welbeck": "pressing_forward",
  "Dara O'Shea": "stopper_cb",
  "Darnell Furlong": "balanced_fb",
  "David Affengruber": "ball_playing_cb",
  "David Brooks": "wide_creator",
  "Declan Rice": "box_to_box",
  "Dejan Kulusevski": "wide_creator",
  "Destiny Udogie": "attacking_fb",
  "Diego Gomez": "attacking_8",
  "Diogo Dalot": "balanced_fb",
  "Dominic Calvert-Lewin": "target_forward",
  "Dominic Solanke": "pressing_forward",
  "Dominik Szoboszlai": "attacking_8",
  "Dwight McNeil": "wide_creator",
  "Eberechi Eze": "scorer_10",
  "Eddie Nketiah": "poacher",
  "El Hadji Malick Diouf": "attacking_fb",
  "Eli Junior Kroupi": "complete_forward",
  "Elliot Anderson": "box_to_box",
  "Ellis Simms": "target_forward",
  "Emile Smith Rowe": "scorer_10",
  "Emiliano Buendia": "creator_10",
  "Emmanuel Emegha": "pressing_forward",
  "Enzo Fernandez": "attacking_8",
  "Enzo Le Fee": "creator_10",
  "Erling Haaland": "poacher",
  "Estevao": "wide_creator",
  "Ethan Ampadu": "anchor_dm",
  "Ethan Pinnock": "stopper_cb",
  "Evan Ferguson": "complete_forward",
  "Evanilson": "pressing_forward",
  "Exequiel Palacios": "box_to_box",
  "Ezri Konsa": "ball_playing_cb",
  "Fabian Schar": "ball_playing_cb",
  "Fabio Carvalho": "scorer_10",
  "Federico Chiesa": "inside_forward",
  "Ferdi Kadioglu": "balanced_fb",
  "Florentino Luis": "destroyer_dm",
  "Florian Wirtz": "creator_10",
  "Frank Onyeka": "destroyer_dm",
  "Gabriel Gudmundsson": "balanced_fb",
  "Gabriel Magalhaes": "stopper_cb",
  "Georginio Rutter": "second_striker",
  "Geovany Quenda": "touchline_winger",
  "Giovanni Leoni": "covering_cb",
  "Gonzalo Garcia": "pressing_forward",
  "Granit Xhaka": "deep_playmaker",
  "Gustavo Hamer": "attacking_8",
  "Habib Diarra": "box_to_box",
  "Haji Wright": "complete_forward",
  "Harry Maguire": "ball_playing_cb",
  "Harry Wilson": "wide_creator",
  "Harvey Barnes": "inside_forward",
  "Hayden Hackney": "deep_playmaker",
  "Hidemasa Morita": "box_to_box",
  "Hugo Ekitike": "complete_forward",
  "Hugo Larsson": "box_to_box",
  "Ian Maatsen": "attacking_fb",
  "Ibrahim Sangare": "destroyer_dm",
  "Igor Jesus": "pressing_forward",
  "Igor Thiago": "target_forward",
  "Ilia Gruev": "deep_playmaker",
  "Iliman Ndiaye": "wide_creator",
  "Ismaila Sarr": "inside_forward",
  "Issa Diop": "stopper_cb",
  "Jack Clarke": "inside_forward",
  "Jack Grealish": "wide_creator",
  "Jack Rudoni": "attacking_8",
  "Jacob Greaves": "covering_cb",
  "Jacob Murphy": "touchline_winger",
  "Jacob Ramsey": "attacking_8",
  "Jaden Philogene": "inside_forward",
  "Jaka Bijol": "stopper_cb",
  "Jake O'Brien": "stopper_cb",
  "James Garner": "deep_playmaker",
  "James Hill": "covering_cb",
  "James Justin": "balanced_fb",
  "James Maddison": "creator_10",
  "James McAtee": "scorer_10",
  "James Tarkowski": "stopper_cb",
  "Jamie Bynoe-Gittens": "touchline_winger",
  "Jan Paul van Hecke": "ball_playing_cb",
  "Jarrad Branthwaite": "covering_cb",
  "Jay Dasilva": "balanced_fb",
  "Jayden Bogle": "attacking_fb",
  "Jean-Philippe Mateta": "target_forward",
  "Jefferson Lerma": "destroyer_dm",
  "Jeremie Frimpong": "attacking_fb",
  "Jeremy Doku": "touchline_winger",
  "Jeremy Jacquet": "ball_playing_cb",
  "Joachim Andersen": "ball_playing_cb",
  "Joao Gomes": "box_to_box",
  "Joao Pedro": "second_striker",
  "Joe Gelhardt": "second_striker",
  "Joe Gomez": "covering_cb",
  "Joe Rodon": "stopper_cb",
  "Joe Willock": "attacking_8",
  "Joelinton": "box_to_box",
  "Johan Manzambi": "box_to_box",
  "John Egan": "stopper_cb",
  "John McGinn": "box_to_box",
  "Jordan Henderson": "controller_cm",
  "Jorgen Strand Larsen": "target_forward",
  "Jorrel Hato": "covering_cb",
  "Joshua Zirkzee": "second_striker",
  "Josko Gvardiol": "ball_playing_cb",
  "Julio Enciso": "scorer_10",
  "Jurrien Timber": "defensive_fb",
  "Justin Kluivert": "scorer_10",
  "Kai Havertz": "second_striker",
  "Kaoru Mitoma": "touchline_winger",
  "Keane Lewis-Potter": "wide_mid",
  "Kenny Tete": "defensive_fb",
  "Kevin": "touchline_winger",
  "Kevin Danso": "stopper_cb",
  "Kevin Schade": "inside_forward",
  "Kiernan Dewsbury-Hall": "attacking_8",
  "Kobbie Mainoo": "controller_cm",
  "Kristoffer Ajer": "ball_playing_cb",
  "Leif Davis": "creative_fullback",
  "Leny Yoro": "covering_cb",
  "Leon Goretzka": "box_to_box",
  "Levi Colwill": "ball_playing_cb",
  "Lewis Cook": "deep_playmaker",
  "Lewis Dunk": "ball_playing_cb",
  "Lewis Hall": "creative_fullback",
  "Liam Delap": "pressing_forward",
  "Lisandro Martinez": "ball_playing_cb",
  "Loum Tchaouna": "touchline_winger",
  "Luca Netz": "attacking_fb",
  "Lucas Bergvall": "attacking_8",
  "Lucas Gourna-Douath": "destroyer_dm",
  "Luka Vuskovic": "stopper_cb",
  "Lukas Nmecha": "target_forward",
  "Luke Shaw": "balanced_fb",
  "Luke Woolfenden": "stopper_cb",
  "Malick Fofana": "touchline_winger",
  "Malick Thiaw": "ball_playing_cb",
  "Malo Gusto": "attacking_fb",
  "Mamadou Sangare": "box_to_box",
  "Manuel Ugarte": "destroyer_dm",
  "Marc Guehi": "ball_playing_cb",
  "Marco Palestra": "attacking_fb",
  "Marcos Senesi": "ball_playing_cb",
  "Marcus Rashford": "inside_forward",
  "Marcus Tavernier": "inside_forward",
  "Martin Odegaard": "creator_10",
  "Martin Zubimendi": "deep_playmaker",
  "Mason Mount": "attacking_8",
  "Mateo Kovacic": "controller_cm",
  "Mateus Fernandes": "box_to_box",
  "Matheus Cunha": "second_striker",
  "Matheus Nunes": "balanced_fb",
  "Mathias Jensen": "controller_cm",
  "Matias Fernandez-Pardo": "inside_forward",
  "Mats Wieffer": "anchor_dm",
  "Matt Grimes": "deep_playmaker",
  "Matt O'Riley": "attacking_8",
  "Matt Targett": "balanced_fb",
  "Matteo Ruggeri": "attacking_fb",
  "Matthijs de Ligt": "stopper_cb",
  "Matty Cash": "balanced_fb",
  "Max Aarons": "balanced_fb",
  "Max Dowman": "creator_10",
  "Maxence Lacroix": "covering_cb",
  "Maxim De Cuyper": "attacking_fb",
  "Merlin Rohl": "box_to_box",
  "Michael Kayode": "attacking_fb",
  "Michael Keane": "stopper_cb",
  "Micky van de Ven": "covering_cb",
  "Mikel Merino": "attacking_8",
  "Mikkel Damsgaard": "creator_10",
  "Milan van Ewijk": "attacking_fb",
  "Milos Kerkez": "attacking_fb",
  "Mohamed Belloumi": "touchline_winger",
  "Mohamed-Ali Cho": "touchline_winger",
  "Mohammed Kudus": "touchline_winger",
  "Moises Caicedo": "anchor_dm",
  "Morgan Gibbs-White": "creator_10",
  "Morgan Rogers": "scorer_10",
  "Murillo": "ball_playing_cb",
  "Mykhailo Mudryk": "touchline_winger",
  "Myles Lewis-Skelly": "balanced_fb",
  "Nathan Collins": "ball_playing_cb",
  "Neco Williams": "balanced_fb",
  "Nico Elvedi": "ball_playing_cb",
  "Nico O'Reilly": "balanced_fb",
  "Nicolas Dominguez": "box_to_box",
  "Nicolas Gonzalez": "anchor_dm",
  "Nicolas Jackson": "pressing_forward",
  "Nikola Milenkovic": "stopper_cb",
  "Noah Okafor": "inside_forward",
  "Noah Sadiki": "box_to_box",
  "Noni Madueke": "touchline_winger",
  "Nordi Mukiele": "defensive_fb",
  "Noussair Mazraoui": "defensive_fb",
  "Ola Aina": "balanced_fb",
  "Oliver McBurnie": "target_forward",
  "Olivier Boscagli": "ball_playing_cb",
  "Omar Alderete": "stopper_cb",
  "Omar Marmoush": "pressing_forward",
  "Oscar Bobb": "wide_creator",
  "Oscar Mingueza": "creative_fullback",
  "Ousmane Diomande": "stopper_cb",
  "Paddy McNair": "stopper_cb",
  "Pascal Gross": "controller_cm",
  "Pascal Struijk": "ball_playing_cb",
  "Patrick Dorgu": "attacking_fb",
  "Pau Torres": "ball_playing_cb",
  "Pedro Neto": "touchline_winger",
  "Pedro Porro": "creative_fullback",
  "Phil Foden": "scorer_10",
  "Piero Hincapie": "defensive_fb",
  "Quinten Timber": "box_to_box",
  "Rayan": "inside_forward",
  "Rayan Ait-Nouri": "attacking_fb",
  "Rayan Cherki": "creator_10",
  "Reece James": "attacking_fb",
  "Reinildo": "defensive_fb",
  "Riccardo Calafiori": "balanced_fb",
  "Rico Henry": "balanced_fb",
  "Rico Lewis": "balanced_fb",
  "Rio Ngumoha": "touchline_winger",
  "Rodrigo Bentancur": "deep_playmaker",
  "Rodrigo Muniz": "target_forward",
  "Romaine Mundle": "inside_forward",
  "Romeo Lavia": "anchor_dm",
  "Ronald Araujo": "stopper_cb",
  "Ross Barkley": "controller_cm",
  "Ruben Dias": "stopper_cb",
  "Ryan Christie": "box_to_box",
  "Ryan Giles": "attacking_fb",
  "Ryan Gravenberch": "box_to_box",
  "Sander Berge": "anchor_dm",
  "Sandro Tonali": "box_to_box",
  "Sasa Lukic": "box_to_box",
  "Savio": "touchline_winger",
  "Sean Longstaff": "box_to_box",
  "Sepp van den Berg": "stopper_cb",
  "Shea Charles": "anchor_dm",
  "Stefanos Tzimas": "poacher",
  "Sven Botman": "ball_playing_cb",
  "Taiwo Awoniyi": "pressing_forward",
  "Takehiro Tomiyasu": "covering_cb",
  "Tammy Abraham": "target_forward",
  "Tarik Muharemovic": "stopper_cb",
  "Tatsuhiro Sakamoto": "touchline_winger",
  "Taylor Harwood-Bellis": "ball_playing_cb",
  "Thierno Barry": "target_forward",
  "Thomas Meunier": "attacking_fb",
  "Tim Iroegbunam": "destroyer_dm",
  "Timothy Castagne": "balanced_fb",
  "Tino Livramento": "attacking_fb",
  "Tom Cairney": "controller_cm",
  "Tosin Adarabioyo": "stopper_cb",
  "Trai Hume": "balanced_fb",
  "Tyler Adams": "anchor_dm",
  "Tyrick Mitchell": "balanced_fb",
  "Tyrone Mings": "stopper_cb",
  "Valentin Barco": "creative_fullback",
  "Victor Lindelof": "ball_playing_cb",
  "Victor Munoz": "touchline_winger",
  "Victor Torp": "attacking_8",
  "Viktor Gyokeres": "pressing_forward",
  "Virgil van Dijk": "ball_playing_cb",
  "Vitalii Mykolenko": "defensive_fb",
  "Vitaly Janelt": "anchor_dm",
  "Wataru Endo": "destroyer_dm",
  "Wesley Fofana": "covering_cb",
  "William Osula": "pressing_forward",
  "William Saliba": "ball_playing_cb",
  "Wilson Isidor": "poacher",
  "Xaver Schlager": "destroyer_dm",
  "Xavi Simons": "creator_10",
  "Yankuba Minteh": "touchline_winger",
  "Yasin Ayari": "box_to_box",
  "Yeremy Pino": "wide_creator",
  "Yoane Wissa": "poacher",
  "Youri Tielemans": "controller_cm"
};

const PACK_ARCHETYPE_OVERRIDE = {
  "current_world": {
    "Cristiano Ronaldo": "poacher",
    "Lionel Messi": "creator_10",
    "Sadio Mane": "inside_forward",
    "Son Heung-min": "inside_forward",
    "Mohamed Salah": "inside_forward",
    "Karim Benzema": "complete_forward",
    "Neymar": "creator_10"
  },
  "all_time_world": {
    "Cristiano Ronaldo": "inside_forward",
    "Lionel Messi": "wide_creator"
  },
  "chaos": {}
};

const GK_STYLE = {
  traditional:{shot:4,command:4,distribution:-10},
  shot_stopper:{shot:6,command:-1,distribution:-9},
  balanced:{shot:3,command:2,distribution:0},
  sweeper:{shot:1,command:1,distribution:7},
  distributor:{shot:0,command:-1,distribution:10}
};
// v12 goalkeeper styles remain global outside the v15 All-Time Prem overlay.
const V12_GLOBAL_GK_OVERRIDE = {
  "Alex Palmer": "traditional",
  "Alisson": "sweeper",
  "Antonin Kinsky": "distributor",
  "Bart Verbruggen": "distributor",
  "Bernd Leno": "shot_stopper",
  "Caoimhin Kelleher": "balanced",
  "Carl Rushworth": "balanced",
  "Christian Walton": "traditional",
  "Dan Bentley": "traditional",
  "David Raya": "balanced",
  "Dean Henderson": "sweeper",
  "Djordje Petrovic": "shot_stopper",
  "Emiliano Martinez": "traditional",
  "Geronimo Rulli": "sweeper",
  "Gianluigi Donnarumma": "shot_stopper",
  "Giorgi Mamardashvili": "shot_stopper",
  "Jack Butland": "traditional",
  "James Trafford": "distributor",
  "Jason Steele": "distributor",
  "Jordan Pickford": "distributor",
  "Kepa Arrizabalaga": "balanced",
  "Konstantinos Tzolakis": "shot_stopper",
  "Marco Bizot": "traditional",
  "Matz Sels": "traditional",
  "Michael Zetterer": "distributor",
  "Michele Di Gregorio": "sweeper",
  "Mike Penders": "sweeper",
  "Nick Pope": "traditional",
  "Robin Roefs": "balanced",
  "Senne Lammens": "shot_stopper",
  "Walter Benitez": "balanced",
  "Zion Suzuki": "distributor"
};
const GK_OVERRIDE = {
  'Peter Schmeichel':'traditional','Petr Cech':'traditional','Edwin van der Sar':'balanced','David de Gea':'shot_stopper',
  'Alisson':'sweeper','Pepe Reina':'sweeper','Shay Given':'shot_stopper','Joe Hart':'traditional','Brad Friedel':'shot_stopper',
  'Hugo Lloris':'sweeper','Jens Lehmann':'sweeper','Tim Howard':'shot_stopper','Emiliano Martinez':'traditional','David Seaman':'traditional',
  'Nigel Martyn':'traditional','Ederson':'distributor','Thibaut Courtois':'shot_stopper','Jordan Pickford':'distributor','Nick Pope':'traditional'
};

function qualityFor(player,pack='all_time_prem'){
  if(pack==='chaos'){
    const candidates=(player.packs||[]).map(p=>{
      if(p==='current_prem' && !V12_NEW_CURRENT_PREM_NAMES.has(player.name)){
        const pair=V11_CURRENT_PREM_QUALITY[player.name]!=null
          ? [V11_CURRENT_PREM_QUALITY[player.name],0]
          : (PACK_TIER_DEFAULTS.current_prem[player.tier] || [81,0]);
        const [peak,bonus]=pair;
        return {pack:p,peak,bonus,quality:round1(clamp(peak+bonus,60,99))};
      }
      // Chaos stays on the v14 legacy All-Time Prem profile; the v15 overhaul is pack-local.
      if(p==='all_time_prem'){
        const [peak,bonus]=QUALITY[player.name] || PACK_TIER_DEFAULTS.all_time_prem[player.tier];
        return {pack:p,peak,bonus,quality:round1(clamp(peak+bonus,60,99))};
      }
      return {pack:p,...qualityFor(player,p)};
    });
    if(!candidates.length) candidates.push({pack:'all_time_world',...qualityFor(player,'all_time_world')});
    return candidates.sort((a,b)=>b.quality-a.quality)[0];
  }
  let pair;
  if(pack==='all_time_prem'){
    // Strict: every v15 All-Time Prem player must have an approved rating.
    pair=ALL_TIME_PREM_V15_QUALITY[player.name];
    if(!pair) throw new Error(`Unrated v15 All-Time Prem footballer: ${player.name}`);
  }
  else if(pack==='current_prem' && CURRENT_PREM_QUALITY[player.name]!=null) pair=[CURRENT_PREM_QUALITY[player.name],0];
  else if(pack==='current_world' && CURRENT_WORLD_QUALITY[player.name]!=null) pair=[CURRENT_WORLD_QUALITY[player.name],0];
  else if(pack==='current_world' && V11_CURRENT_PREM_QUALITY[player.name]!=null) pair=[V11_CURRENT_PREM_QUALITY[player.name],0];
  else if(pack==='all_time_world' && ALL_TIME_WORLD_QUALITY[player.name]!=null) pair=[ALL_TIME_WORLD_QUALITY[player.name],0];
  else if(pack==='all_time_world' && V14_ALL_TIME_PREM_ID_SET.has(player.id)) pair=QUALITY[player.name] || PACK_TIER_DEFAULTS.all_time_prem[player.tier];
  pair = pair || PACK_TIER_DEFAULTS[pack]?.[player.tier] || PACK_TIER_DEFAULTS.all_time_world[player.tier] || [81,0.25];
  const [peak,bonus]=pair;
  return {pack,peak,bonus,quality:round1(clamp(peak+bonus,60,99))};
}

const GLOBAL_GK_OVERRIDE_EXTRA = {
  "Gianluigi Buffon": "traditional",
  "Iker Casillas": "shot_stopper",
  "Manuel Neuer": "sweeper",
  "Lev Yashin": "traditional",
  "Dino Zoff": "traditional",
  "Oliver Kahn": "traditional",
  "Gordon Banks": "traditional",
  "Gianluigi Donnarumma": "shot_stopper",
  "Mike Maignan": "sweeper",
  "Jan Oblak": "shot_stopper"
};

function defaultArchetype(player){
  const p=player.positions[0];
  if(p==='CB') return 'stopper_cb';
  if(p==='LB'||p==='RB') return 'balanced_fb';
  if(p==='DM') return 'anchor_dm';
  if(p==='CM') return 'controller_cm';
  if(p==='AM') return 'creator_10';
  if(p==='LM'||p==='RM') return 'wide_mid';
  if(p==='LW'||p==='RW') return 'inside_forward';
  if(p==='ST') return 'complete_forward';
  return 'controller_cm';
}

function goalkeeperSkills(player,quality,pack){
  if(player.positions[0]!=='GK'){
    // Outfielders in goal are intentionally disastrous. Better ball players may distribute a little better,
    // but shot-stopping and command remain extremely poor.
    const profile=outfieldProfile(player,quality,pack);
    return {shotStopping:18,command:16,distribution:clamp(18+profile.traits.progression*0.25,18,42)};
  }
  const style=(pack==='all_time_prem' && ALL_TIME_PREM_V15_GK_STYLES[player.name]) || V12_GLOBAL_GK_OVERRIDE[player.name]||GK_OVERRIDE[player.name]||GLOBAL_GK_OVERRIDE_EXTRA[player.name]||'balanced';
  const mod=GK_STYLE[style];
  return {
    shotStopping:round1(clamp(quality+mod.shot,55,99)),
    command:round1(clamp(quality+mod.command,55,99)),
    distribution:round1(clamp(quality+mod.distribution,45,99))
  };
}

function outfieldProfile(player,quality,pack){
  if(player.positions[0]==='GK'){
    const t=ARCHETYPES.goalkeeper_outfield;
    const traits=Object.fromEntries(TRAIT_NAMES.map((n,i)=>[n,t.traits[i]]));
    return {archetype:'goalkeeper_outfield',role:{defence:t.role[0],midfield:t.role[1],attack:t.role[2]},traits};
  }
  const archetype=(pack==='all_time_prem' && ALL_TIME_PREM_V15_ROLES[player.name]) || V12_GLOBAL_ARCHETYPE_OVERRIDE[player.name] || PACK_ARCHETYPE_OVERRIDE[pack]?.[player.name] || ARCHETYPE_OVERRIDE[player.name] || GLOBAL_ARCHETYPE_EXTRA[player.name] || defaultArchetype(player);
  const tpl=ARCHETYPES[archetype]||ARCHETYPES.controller_cm;
  const traits={}; TRAIT_NAMES.forEach((n,i)=>traits[n]=tpl.traits[i]);
  return {archetype,role:{defence:tpl.role[0],midfield:tpl.role[1],attack:tpl.role[2]},traits};
}

function getProfile(player,pack='all_time_prem'){
  const q=qualityFor(player,pack);
  const effectivePack=pack==='chaos' ? q.pack : pack;
  // The Chaos profile intentionally keeps v14 roles for its unchanged legacy roster.
  const stylePack=pack==='chaos' && effectivePack==='all_time_prem' ? 'chaos' : effectivePack;
  const out=outfieldProfile(player,q.quality,stylePack);
  return {
    sourcePack:effectivePack, peak:q.peak, sustainedBonus:q.bonus, quality:q.quality,
    archetype:out.archetype, role:out.role, traits:out.traits,
    goalkeeper:goalkeeperSkills(player,q.quality,stylePack)
  };
}

// Generic positional relationship fallback. Listed secondary positions are handled before this table at 97%.
const FIT = {
  'RB>LB':0.82,'LB>RB':0.82,
  'RB>CB':0.84,'LB>CB':0.84,'CB>RB':0.80,'CB>LB':0.80,
  'DM>CB':0.90,'CB>DM':0.87,
  'CM>DM':0.91,'DM>CM':0.91,'CM>AM':0.91,'AM>CM':0.87,
  'DM>AM':0.78,'AM>DM':0.74,
  'RW>LW':0.90,'LW>RW':0.90,
  'RW>RM':0.94,'RM>RW':0.94,'LW>LM':0.94,'LM>LW':0.94,
  'RM>LM':0.88,'LM>RM':0.88,
  'ST>RW':0.84,'ST>LW':0.84,'RW>ST':0.87,'LW>ST':0.87,
  'AM>RW':0.88,'AM>LW':0.88,'RW>AM':0.86,'LW>AM':0.86,
  'CM>RM':0.85,'CM>LM':0.85,'RM>CM':0.84,'LM>CM':0.84,
  'RB>RM':0.80,'LB>LM':0.80,'RM>RB':0.73,'LM>LB':0.73,
  'DM>RB':0.78,'DM>LB':0.78,'RB>DM':0.80,'LB>DM':0.80,
  'CB>CM':0.73,'CM>CB':0.79,
  'ST>AM':0.82,'AM>ST':0.86,
  'ST>CM':0.69,'RW>CM':0.72,'LW>CM':0.72,'CM>RW':0.78,'CM>LW':0.78,
  'RW>RM':0.94,'LW>LM':0.94,'RM>LW':0.82,'LM>RW':0.82,
  'RB>RW':0.68,'LB>LW':0.68,'RW>RB':0.64,'LW>LB':0.64,
  'CB>ST':0.56,'CB>RW':0.55,'CB>LW':0.55,
  'ST>CB':0.54,'RW>CB':0.55,'LW>CB':0.55,
  'ST>LB':0.58,'ST>RB':0.58,'LW>RB':0.60,'RW>LB':0.60,
  'LB>ST':0.58,'RB>ST':0.58,
  'DM>ST':0.66,'ST>DM':0.60,'AM>CB':0.58,'CB>AM':0.60
};

function broadFallback(from,to){
  if(from==='GK'||to==='GK') return 0.25;
  const def=new Set(['LB','RB','CB','DM']);
  const mid=new Set(['DM','CM','AM','LM','RM']);
  const att=new Set(['AM','LM','RM','LW','RW','ST']);
  if(def.has(from)&&def.has(to)) return 0.74;
  if(mid.has(from)&&mid.has(to)) return 0.78;
  if(att.has(from)&&att.has(to)) return 0.76;
  if((def.has(from)&&mid.has(to))||(mid.has(from)&&def.has(to))) return 0.66;
  if((mid.has(from)&&att.has(to))||(att.has(from)&&mid.has(to))) return 0.70;
  return 0.56;
}

function positionalFit(player,slot){
  if(player.positions[0]===slot) return 1.0;
  if(player.positions.slice(1).includes(slot)) return 0.97;
  let best=0;
  for(const natural of player.positions){
    best=Math.max(best,FIT[`${natural}>${slot}`] ?? broadFallback(natural,slot));
  }
  return clamp(best,0.25,0.94);
}

const SLOT_REQUIREMENTS={
  GK:{gk:{shotStopping:0.48,command:0.30,distribution:0.22}},
  CB:{protection:0.58,progression:0.25,directness:0.07,creativity:0.10},
  LB:{protection:0.38,progression:0.20,width:0.27,directness:0.15},
  RB:{protection:0.38,progression:0.20,width:0.27,directness:0.15},
  DM:{protection:0.42,progression:0.32,creativity:0.18,directness:0.08},
  CM:{protection:0.18,progression:0.34,creativity:0.30,goalThreat:0.10,directness:0.08},
  AM:{progression:0.16,creativity:0.42,goalThreat:0.30,directness:0.12},
  LM:{progression:0.16,creativity:0.22,goalThreat:0.14,width:0.30,directness:0.18},
  RM:{progression:0.16,creativity:0.22,goalThreat:0.14,width:0.30,directness:0.18},
  LW:{creativity:0.20,goalThreat:0.32,width:0.22,directness:0.26},
  RW:{creativity:0.20,goalThreat:0.32,width:0.22,directness:0.26},
  ST:{creativity:0.14,goalThreat:0.58,directness:0.28}
};

function traitSuitability(profile,slot){
  const req=SLOT_REQUIREMENTS[slot]||SLOT_REQUIREMENTS.CM;
  if(req.gk){
    const g=profile.goalkeeper;
    return Object.entries(req.gk).reduce((s,[k,w])=>s+(g[k]||0)*w,0);
  }
  return Object.entries(req).reduce((s,[k,w])=>s+(profile.traits[k]||0)*w,0);
}

function slotUnitWeights(slot){
  if(slot==='GK'||slot==='CB') return {defence:1,midfield:0,attack:0};
  if(slot==='LB'||slot==='RB') return {defence:0.85,midfield:0.15,attack:0};
  if(slot==='DM') return {defence:0.20,midfield:0.80,attack:0};
  if(slot==='CM') return {defence:0,midfield:1,attack:0};
  if(slot==='LM'||slot==='RM') return {defence:0,midfield:0.75,attack:0.25};
  if(slot==='AM') return {defence:0,midfield:0.65,attack:0.35};
  return {defence:0,midfield:0,attack:1};
}

function playerUnitValue(player,slot,profile,fit){
  if(slot==='GK'){
    const g=profile.goalkeeper;
    const gkComposite=g.shotStopping*0.52+g.command*0.30+g.distribution*0.18;
    const qualityFactor=player.positions[0]==='GK' ? (0.80*fit+0.20*gkComposite/100) : (0.55*fit+0.45*gkComposite/100);
    return profile.quality*qualityFactor;
  }
  const trait=traitSuitability(profile,slot)/100;
  return profile.quality*(0.82*fit+0.18*trait);
}

function avg(arr){return arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:0;}
function shortageScore(value,target){return clamp(value/target*100,0,100);}
function rangeScore(value,min,max){
  if(value>=min&&value<=max) return 100;
  const dist=value<min?min-value:value-max;
  return clamp(100-dist*18,25,100);
}

// v11 universal unit balances. The All-Time archetype database remains unchanged.
// Unit scoring is intentionally independent of the tactical slot-share matrices used by v10.
const V11_TRAIT_PROVIDER_WEIGHTS=[1,0.35,0.20,0.10,0.05,0.03];
const V11_UNIT_TARGETS={
  attack:{1:[110,95,105],2:[140,125,135],3:[157,142,152],4:[162,147,157]},
  midfield:{2:[112,135,123,105,113],3:[128,151,139,121,129],
    4:[133,156,144,126,134],5:[137,160,148,130,138],
    // The only six-midfielder formation is 3-4-2-1. Provisional +3 rule, accepted as build default.
    6:[140,163,151,133,141]},
  defence:{3:[160,140],4:[163,145],5:[168,155]}
};
const V11_UNIT_REQUIREMENTS={
  attack:[['goalThreat',0.45],['creativity',0.35],['directness',0.20]],
  midfield:[['protection',0.30],['progression',0.30],['creativity',0.20],['goalThreat',0.10],['directness',0.10]],
  defence:[['protection',0.70],['progression',0.30]]
};
const V11_UNIT_BY_SLOT={GK:'defence',CB:'defence',LB:'defence',RB:'defence',DM:'midfield',CM:'midfield',AM:'midfield',LM:'midfield',RM:'midfield',LW:'attack',RW:'attack',ST:'attack'};
function v11TraitCoverage(members,trait,weights=V11_TRAIT_PROVIDER_WEIGHTS){
  return members.map(d=>d.profile.traits[trait]||0).sort((a,b)=>b-a)
    .reduce((acc,v,index)=>acc+v*(weights[index]||0),0);
}
function v11WidthSide(details,side){
  const allowed=side==='left'?['LW','LM','LB']:['RW','RM','RB'];
  const widths=details.filter(d=>allowed.includes(d.slot)).map(d=>({
    name:d.player.name,slot:d.slot,effectiveWidth:(d.profile.traits.width||0)*(d.slot==='LB'||d.slot==='RB'?0.85:1)
  })).sort((a,b)=>b.effectiveWidth-a.effectiveWidth);
  const strongest=widths[0]?.effectiveWidth||0;
  const coverage=strongest+0.15*(widths[1]?.effectiveWidth||0);
  const ordinary=clamp(100*coverage/85,0,100);
  const providerFloorCap=strongest<80?strongest/80*100:100;
  return {score:Math.min(ordinary,providerFloorCap),strongest,coverage,providers:widths};
}
function assessLineup(entries,pack='all_time_prem'){
  if(!Array.isArray(entries)||entries.length!==11) throw new Error('Simulation needs exactly 11 lineup entries.');
  const details=entries.map(({player,slot})=>{
    if(!V11_UNIT_BY_SLOT[slot]) throw new Error(`Unsupported position ${slot}`);
    const profile=getProfile(player,pack);
    const fit=positionalFit(player,slot);
    // Hard exception: any outfield player at GK always contributes exactly 0 quality.
    const value=slot==='GK' && player.positions?.[0]!=='GK' ? 0 : profile.quality*(0.20+0.80*fit);
    return {player,slot,profile,fit,value,unit:V11_UNIT_BY_SLOT[slot]};
  });
  const grouped={attack:[],midfield:[],defence:[]};
  for(const d of details) grouped[d.unit].push(d);
  const outfieldDefenders=grouped.defence.filter(d=>d.slot!=='GK');
  const unitBalance={},unitRaw={},unitTraitScores={};
  const unitsToScore={attack:grouped.attack,midfield:grouped.midfield,defence:outfieldDefenders};
  for(const unit of ['attack','midfield','defence']){
    const eligible=unitsToScore[unit];
    const all=grouped[unit]; // GK contributes to raw Defence quality only.
    const targets=V11_UNIT_TARGETS[unit][eligible.length];
    if(!targets) throw new Error(`Missing v11 ${unit} targets for ${eligible.length} players.`);
    unitRaw[unit]=avg(all.map(d=>d.value));
    const traitScores={};
    let balance=0;
    for(const [i,[trait,weight]] of V11_UNIT_REQUIREMENTS[unit].entries()){
      const coverage=v11TraitCoverage(eligible,trait);
      const score=clamp(100*coverage/targets[i],0,100);
      traitScores[trait]={score,coverage,target:targets[i]};
      balance+=weight*score;
    }
    unitBalance[unit]=balance;
    unitTraitScores[unit]=traitScores;
  }
  const attack=unitRaw.attack*(0.65+0.35*unitBalance.attack/100);
  const midfield=unitRaw.midfield*(0.65+0.35*unitBalance.midfield/100);
  const defence=unitRaw.defence*(0.65+0.35*unitBalance.defence/100);
  const left=v11WidthSide(details,'left'),right=v11WidthSide(details,'right');
  const width=0.25*(left.score+right.score)+0.50*Math.min(left.score,right.score);
  const connect=(from,fromTrait,fromTarget,to,toTrait,toTarget)=>{
    // Cross-unit connections use 100% best + 25% second only.
    const source=clamp(100*v11TraitCoverage(unitsToScore[from],fromTrait,[1,0.25])/fromTarget,0,100);
    const destination=clamp(100*v11TraitCoverage(unitsToScore[to],toTrait,[1,0.25])/toTarget,0,100);
    return {score:Math.sqrt(source*destination),source,destination};
  };
  const buildup=connect('defence','progression',108,'midfield','progression',115);
  const creation=connect('midfield','creativity',115,'attack','goalThreat',115);
  const shielding=connect('midfield','protection',95,'defence','protection',125);
  const teamBalance=0.25*buildup.score+0.30*creation.score+0.25*shielding.score+0.20*width;
  const overall=0.90*(0.34*attack+0.33*midfield+0.33*defence)+0.10*teamBalance;
  // Informational only: fit is already reflected in adjusted player quality.
  const fitScore=avg(details.map(d=>d.fit))*100;
  return {overall,attack,midfield,defence,positionalFit:fitScore,teamBalance,
    attackBalance:unitBalance.attack,midfieldBalance:unitBalance.midfield,
    defenceBalance:unitBalance.defence,width,
    unitRaw,unitTraitScores,
    teamLinks:{buildup,creation,shielding,left,right},details};
}
function publicAssessment(a){
  const round=x=>Math.round(clamp(x,0,100));
  return {overall:round(a.overall),attack:round(a.attack),midfield:round(a.midfield),
    defence:round(a.defence),positionalFit:round(a.positionalFit),
    teamBalance:round(a.teamBalance),attackBalance:round(a.attackBalance),
    midfieldBalance:round(a.midfieldBalance),defenceBalance:round(a.defenceBalance),
    width:round(a.width)};
}

function poisson(lambda){
  const L=Math.exp(-lambda); let k=0,p=1;
  do{k++;p*=Math.random();}while(p>L&&k<18);
  return k-1;
}
function scorerSlotMultiplier(slot){
  if(slot==='ST')return 1.45;if(slot==='LW'||slot==='RW')return 1.28;if(slot==='AM')return 1.10;
  if(slot==='LM'||slot==='RM')return 0.72;if(slot==='CM')return 0.60;if(slot==='DM')return 0.34;
  if(slot==='LB'||slot==='RB')return 0.26;if(slot==='CB')return 0.22;return 0.01;
}
function assisterSlotMultiplier(slot){
  if(slot==='AM')return 1.35;if(slot==='LW'||slot==='RW')return 1.25;if(slot==='LM'||slot==='RM')return 1.18;
  if(slot==='CM')return 1.12;if(slot==='ST')return 0.92;if(slot==='DM')return 0.78;
  if(slot==='LB'||slot==='RB')return 0.86;if(slot==='CB')return 0.42;return 0.01;
}
function chooseWeighted(items,weightFn){
  const weighted=items.map(x=>({x,w:Math.max(0.001,weightFn(x))}));
  const total=weighted.reduce((s,v)=>s+v.w,0); let roll=Math.random()*total;
  for(const v of weighted){roll-=v.w;if(roll<=0)return v.x;} return weighted[weighted.length-1].x;
}
function chooseScorer(assessment){
  return chooseWeighted(assessment.details,d=>{
    const threat=d.profile.traits.goalThreat/100;
    return Math.pow(threat,1.7)*Math.pow(d.profile.quality/90,1.5)*d.fit*scorerSlotMultiplier(d.slot);
  });
}
function chooseAssister(assessment,scorer){
  const candidates=assessment.details.filter(d=>d.player.id!==scorer.player.id && d.slot!=='GK');
  if(!candidates.length) return null;
  return chooseWeighted(candidates,d=>{
    const t=d.profile.traits;
    const creation=(0.48*t.creativity+0.32*t.progression+0.20*t.width)/100;
    return Math.pow(Math.max(0.08,creation),1.45)*Math.pow(d.profile.quality/90,0.7)*d.fit*assisterSlotMultiplier(d.slot);
  });
}
function goalMinute(extra=false){
  if(extra) return 91+Math.floor(Math.pow(Math.random(),0.88)*30);
  return 1+Math.floor(Math.pow(Math.random(),0.82)*90);
}
function makeGoals(count,assessment,extra=false){
  const goals=[];
  for(let i=0;i<count;i++){
    const scorer=chooseScorer(assessment);
    const assisted=Math.random()<0.78;
    const assister=assisted?chooseAssister(assessment,scorer):null;
    goals.push({
      player:scorer.player.name,playerId:scorer.player.id,minute:goalMinute(extra),
      assist:assister?.player?.name||null,assistId:assister?.player?.id??null
    });
  }
  return goals.sort((a,b)=>a.minute-b.minute);
}
function hasNaturalKeeper(assessment){
  const keeper=assessment.details.find(d=>d.slot==='GK');
  return !!keeper && keeper.player.positions?.[0]==='GK';
}
// Final nonlinear match-engine calibration: small rating edges earn a stronger
// advantage, while the extra amplification tapers for larger differences.
// Signed, symmetric transformation; applied separately to each matchup edge.
function nonlinearRatingEdge(d){
  return d*(1+2.2/(1+Math.abs(d)/3));
}
function expectedGoals(a,b,homeAdvantage){
  const attackEdge=a.attack-b.defence;
  const midfieldEdge=a.midfield-b.midfield;
  const overallEdge=a.overall-b.overall;
  // Only the three rating differences are transformed. The baseline,
  // their coefficients, and the existing home advantage remain unchanged.
  let log=Math.log(1.32)
    +0.021*nonlinearRatingEdge(attackEdge)
    +0.016*nonlinearRatingEdge(midfieldEdge)
    +0.023*nonlinearRatingEdge(overallEdge)
    +(homeAdvantage?0.20:0);
  // A non-goalkeeper in goal is already punished in the ratings, but remains an exceptional match-day weakness.
  if(!hasNaturalKeeper(b)) log+=Math.log(1.20);
  return clamp(Math.exp(log),0.10,5.5);
}
function simulateShotsOnTarget(goals,xg){
  const extra=poisson(clamp(0.9+xg*1.45,0.8,7.0));
  return goals+extra;
}
function ratingNoise(){
  return ((Math.random()+Math.random()+Math.random())-1.5)*0.36;
}
function performanceRatings(team,opponent,{goalsFor,goalsAgainst,goalEvents,saves,xgFor}){
  const scorerCounts=new Map(),assistCounts=new Map();
  for(const g of goalEvents){
    scorerCounts.set(g.playerId,(scorerCounts.get(g.playerId)||0)+1);
    if(g.assistId!==null&&g.assistId!==undefined) assistCounts.set(g.assistId,(assistCounts.get(g.assistId)||0)+1);
  }
  const won=goalsFor>goalsAgainst,draw=goalsFor===goalsAgainst;
  const resultBase=won?0.36:(draw?0.06:-0.28);
  const margin=clamp((goalsFor-goalsAgainst)*0.07,-0.25,0.25);
  const avgValue=avg(team.assessment.details.map(d=>d.value));
  const keeper=team.assessment.details.find(d=>d.slot==='GK');
  return team.assessment.details.map(d=>{
    const goals=scorerCounts.get(d.player.id)||0;
    const assists=assistCounts.get(d.player.id)||0;
    let unitEdge=0;
    if(['ST','LW','RW','AM'].includes(d.slot)) unitEdge=team.assessment.attack-opponent.assessment.defence;
    else if(['DM','CM','LM','RM'].includes(d.slot)) unitEdge=team.assessment.midfield-opponent.assessment.midfield;
    else unitEdge=team.assessment.defence-opponent.assessment.attack;
    unitEdge=clamp(unitEdge*0.012,-0.22,0.22);
    const underlying=clamp((d.value-avgValue)/32,-0.16,0.16);
    let rating=6.32+resultBase+margin+unitEdge+underlying+ratingNoise();
    rating+=goals*0.88+assists*0.48;
    if(d.slot==='GK'){
      rating+=Math.min(0.90,saves*0.12);
      if(goalsAgainst===0) rating+=0.58;
      rating-=Math.min(0.82,goalsAgainst*0.16);
      if(d.player.positions?.[0]!=='GK') rating-=0.22;
    } else if(['CB','LB','RB','DM'].includes(d.slot)){
      if(goalsAgainst===0) rating+=d.slot==='DM'?0.20:0.40;
      rating-=Math.min(0.42,goalsAgainst*(d.slot==='DM'?0.05:0.075));
    } else if(['CM','LM','RM'].includes(d.slot) && goalsAgainst===0){
      rating+=0.08;
    }
    if(['ST','LW','RW','AM','LM','RM'].includes(d.slot)) rating+=Math.min(0.20,goalsFor*0.045);
    // Slightly reward producing more than the team's xG expectation, without dominating event stats.
    rating+=clamp((goalsFor-xgFor)*0.045,-0.12,0.12);
    return {playerId:d.player.id,player:d.player.name,slot:d.slot,rating:round1(clamp(rating,4.0,9.9)),goals,assists,saves:d.player.id===keeper?.player?.id?saves:0};
  });
}
function playerOfMatch(homeRatings,awayRatings){
  const all=[...homeRatings,...awayRatings];
  all.sort((a,b)=>b.rating-a.rating||b.goals-a.goals||b.assists-a.assists||b.saves-a.saves||a.player.localeCompare(b.player));
  return all[0]?{playerId:all[0].playerId,player:all[0].player,rating:all[0].rating}:null;
}

function simulateMatch(home,away,{neutral=false,knockout=false}={}){
  const homeXg=expectedGoals(home.assessment,away.assessment,!neutral);
  const awayXg=expectedGoals(away.assessment,home.assessment,false);
  let hg=poisson(homeXg), ag=poisson(awayXg);
  let homeGoals=makeGoals(hg,home.assessment,false), awayGoals=makeGoals(ag,away.assessment,false);
  let wentExtraTime=false, penalties=null;
  if(knockout&&hg===ag){
    wentExtraTime=true;
    const eh=poisson(homeXg/3.1), ea=poisson(awayXg/3.1);
    hg+=eh;ag+=ea;
    homeGoals=homeGoals.concat(makeGoals(eh,home.assessment,true)).sort((a,b)=>a.minute-b.minute);
    awayGoals=awayGoals.concat(makeGoals(ea,away.assessment,true)).sort((a,b)=>a.minute-b.minute);
    if(hg===ag){
      let hp=0,ap=0;
      const homeChance=clamp(0.75+(home.assessment.overall-away.assessment.overall)*0.002,0.65,0.85);
      const awayChance=clamp(0.75+(away.assessment.overall-home.assessment.overall)*0.002,0.65,0.85);
      for(let i=0;i<5;i++){if(Math.random()<homeChance)hp++;if(Math.random()<awayChance)ap++;}
      while(hp===ap){if(Math.random()<homeChance)hp++;if(Math.random()<awayChance)ap++;}
      penalties={home:hp,away:ap};
    }
  }
  const homeSot=simulateShotsOnTarget(hg,homeXg),awaySot=simulateShotsOnTarget(ag,awayXg);
  const homeSaves=Math.max(0,awaySot-ag),awaySaves=Math.max(0,homeSot-hg);
  const homeRatings=performanceRatings(home,away,{goalsFor:hg,goalsAgainst:ag,goalEvents:homeGoals,saves:homeSaves,xgFor:homeXg});
  const awayRatings=performanceRatings(away,home,{goalsFor:ag,goalsAgainst:hg,goalEvents:awayGoals,saves:awaySaves,xgFor:awayXg});
  const pom=playerOfMatch(homeRatings,awayRatings);
  return {
    homeId:home.id,awayId:away.id,homeName:home.name,awayName:away.name,
    homeGoals:hg,awayGoals:ag,homeScorers:homeGoals,awayScorers:awayGoals,
    homeShotsOnTarget:homeSot,awayShotsOnTarget:awaySot,homeSaves,awaySaves,
    homePlayerRatings:homeRatings,awayPlayerRatings:awayRatings,playerOfMatch:pom,
    wentExtraTime,penalties,
    winnerId: penalties ? (penalties.home>penalties.away?home.id:away.id) : (hg===ag?null:(hg>ag?home.id:away.id))
  };
}

function scheduleFor(teams){
  const shuffle=(items)=>{
    const out=[...items];
    for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}
    return out;
  };
  const {homeAwayCycles}=require('./balancedSeason');
  const homeAwaySets=homeAwayCycles(teams.length);
  const gameweeks=[];
  let gw=1;
  const makeLeg=(ordered)=>{
    const arr=[...ordered];
    if(arr.length%2===1)arr.push(null);
    const rounds=[];
    const total=arr.length;
    for(let r=0;r<total-1;r++){
      const fixtures=[];const byeIds=[];
      for(let i=0;i<total/2;i++){
        const a=arr[i],b=arr[total-1-i];
        if(!a||!b){const team=a||b;if(team)byeIds.push(team.id);continue;}
        // Alternating the first-leg orientation avoids one team always opening at home.
        const flip=((r+i)%2)===1;
        fixtures.push(flip?[b,a]:[a,b]);
      }
      rounds.push({fixtures,byeIds});
      const fixed=arr[0],rest=arr.slice(1);
      rest.unshift(rest.pop());
      arr.splice(0,arr.length,fixed,...rest);
    }
    return rounds;
  };
  for(let set=0;set<homeAwaySets;set++){
    const firstLeg=makeLeg(shuffle(teams));
    for(const round of firstLeg)gameweeks.push({number:gw++,fixtures:round.fixtures,byeIds:round.byeIds});
    for(const round of firstLeg)gameweeks.push({
      number:gw++,
      fixtures:round.fixtures.map(([h,a])=>[a,h]),
      byeIds:[...round.byeIds]
    });
  }
  return gameweeks;
}

function blankRow(t){return {id:t.id,name:t.name,p:0,w:0,d:0,l:0,gf:0,ga:0,gd:0,pts:0};}
function tableFromResults(teams,matches){
  const map=new Map(teams.map(t=>[t.id,blankRow(t)]));
  for(const m of matches){
    const h=map.get(m.homeId),a=map.get(m.awayId); if(!h||!a)continue;
    h.p++;a.p++;h.gf+=m.homeGoals;h.ga+=m.awayGoals;a.gf+=m.awayGoals;a.ga+=m.homeGoals;
    if(m.homeGoals>m.awayGoals){h.w++;a.l++;h.pts+=3;}else if(m.homeGoals<m.awayGoals){a.w++;h.l++;a.pts+=3;}else{h.d++;a.d++;h.pts++;a.pts++;}
  }
  for(const r of map.values()) r.gd=r.gf-r.ga;
  const rows=[...map.values()];
  rows.sort((a,b)=>b.pts-a.pts||b.gd-a.gd||b.gf-a.gf||a.name.localeCompare(b.name));

  // Apply head-to-head mini-table only to groups still tied on points, GD and GF.
  let i=0;
  while(i<rows.length){
    let j=i+1;while(j<rows.length&&rows[j].pts===rows[i].pts&&rows[j].gd===rows[i].gd&&rows[j].gf===rows[i].gf)j++;
    if(j-i>1){
      const ids=new Set(rows.slice(i,j).map(r=>r.id));
      const mini=tableFromResultsNoH2H(rows.slice(i,j).map(r=>({id:r.id,name:r.name})),matches.filter(m=>ids.has(m.homeId)&&ids.has(m.awayId)));
      const order=new Map(mini.map((r,k)=>[r.id,k]));
      const part=rows.slice(i,j).sort((a,b)=>(order.get(a.id)??99)-(order.get(b.id)??99));
      rows.splice(i,j-i,...part);
    }
    i=j;
  }
  return rows;
}
function tableFromResultsNoH2H(teams,matches){
  const map=new Map(teams.map(t=>[t.id,blankRow(t)]));
  for(const m of matches){
    const h=map.get(m.homeId),a=map.get(m.awayId);if(!h||!a)continue;
    h.p++;a.p++;h.gf+=m.homeGoals;h.ga+=m.awayGoals;a.gf+=m.awayGoals;a.ga+=m.homeGoals;
    if(m.homeGoals>m.awayGoals){h.w++;a.l++;h.pts+=3;}else if(m.homeGoals<m.awayGoals){a.w++;h.l++;a.pts+=3;}else{h.d++;a.d++;h.pts++;a.pts++;}
  }
  for(const r of map.values())r.gd=r.gf-r.ga;
  return [...map.values()].sort((a,b)=>b.pts-a.pts||b.gd-a.gd||b.gf-a.gf||a.name.localeCompare(b.name));
}

function tiedAtTopAfterAllCriteria(table,matches){
  if(table.length<2)return [table[0]?.id].filter(Boolean);
  const top=table[0];
  const candidates=table.filter(r=>r.pts===top.pts&&r.gd===top.gd&&r.gf===top.gf);
  if(candidates.length<=1)return [top.id];
  const ids=new Set(candidates.map(x=>x.id));
  const mini=tableFromResultsNoH2H(candidates.map(r=>({id:r.id,name:r.name})),matches.filter(m=>ids.has(m.homeId)&&ids.has(m.awayId)));
  const mtop=mini[0];
  return mini.filter(r=>r.pts===mtop.pts&&r.gd===mtop.gd&&r.gf===mtop.gf).map(r=>r.id);
}

function aggregatePlayerStats(teams,matches){
  const stats=new Map();
  for(const t of teams){
    for(const d of t.assessment.details){
      const key=`${t.id}:${d.player.id}`;
      stats.set(key,{playerId:d.player.id,player:d.player.name,managerId:t.id,managerName:t.name,deployedSlot:d.slot,apps:0,goals:0,assists:0,saves:0,cleanSheets:0,totalRating:0});
    }
  }
  for(const m of matches){
    const process=(teamId,ratings,events,saves,conceded)=>{
      for(const r of ratings||[]){
        const st=stats.get(`${teamId}:${r.playerId}`); if(!st)continue;
        st.apps++;st.totalRating+=r.rating;st.saves+=r.saves||0;
        if(conceded===0 && ['GK','CB','LB','RB','DM'].includes(st.deployedSlot)) st.cleanSheets++;
      }
      for(const g of events||[]){
        const scorer=stats.get(`${teamId}:${g.playerId}`);if(scorer)scorer.goals++;
        if(g.assistId!==null&&g.assistId!==undefined){const assister=stats.get(`${teamId}:${g.assistId}`);if(assister)assister.assists++;}
      }
    };
    process(m.homeId,m.homePlayerRatings,m.homeScorers,m.homeSaves,m.awayGoals);
    process(m.awayId,m.awayPlayerRatings,m.awayScorers,m.awaySaves,m.homeGoals);
  }
  return [...stats.values()].map(s=>({
    playerId:s.playerId,player:s.player,managerId:s.managerId,managerName:s.managerName,deployedSlot:s.deployedSlot,
    apps:s.apps,goals:s.goals,assists:s.assists,saves:s.saves,cleanSheets:s.cleanSheets,
    avgRating:s.apps?Math.round((s.totalRating/s.apps)*100)/100:0
  }));
}

const TOTS_FORMATIONS={
  '4-3-3':['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'],
  '4-4-2':['GK','LB','CB','CB','RB','LM','CM','CM','RM','ST','ST'],
  '4-2-3-1':['GK','LB','CB','CB','RB','DM','DM','LW','AM','RW','ST'],
  '4-1-4-1':['GK','LB','CB','CB','RB','DM','LM','CM','CM','RM','ST'],
  '3-5-2':['GK','CB','CB','CB','LM','CM','CM','AM','RM','ST','ST'],
  '3-4-3':['GK','CB','CB','CB','LM','CM','CM','RM','LW','ST','RW'],
  '5-3-2':['GK','LB','CB','CB','CB','RB','CM','CM','CM','ST','ST']
};
function totsEligible(deployed,target){
  if(target==='GK') return deployed==='GK';
  if(target==='CB') return deployed==='CB';
  if(target==='LB') return ['LB','LWB'].includes(deployed);
  if(target==='RB') return ['RB','RWB'].includes(deployed);
  if(target==='DM') return ['DM','CM'].includes(deployed);
  if(target==='CM') return ['DM','CM','AM'].includes(deployed);
  if(target==='AM') return ['AM','CM'].includes(deployed);
  if(target==='LM') return ['LM','LW','LWB'].includes(deployed);
  if(target==='RM') return ['RM','RW','RWB'].includes(deployed);
  if(target==='LW') return ['LW','LM'].includes(deployed);
  if(target==='RW') return ['RW','RM'].includes(deployed);
  if(target==='ST') return ['ST','CF'].includes(deployed);
  return deployed===target;
}
// Hungarian assignment: 11 formation slots to unique players, maximizing average match rating.
function bestTotsForFormation(playerStats,formation,slots){
  const players=playerStats;
  const n=slots.length,m=players.length;
  if(m<n)return null;
  const cost=Array.from({length:n},(_,i)=>players.map(p=>{
    if(!totsEligible(p.deployedSlot,slots[i])) return 1e6;
    const tie=(p.goals*3+p.assists*2+p.cleanSheets*0.35+p.saves*0.08)/1000;
    return -(p.avgRating+tie);
  }));
  const u=new Array(n+1).fill(0),v=new Array(m+1).fill(0),p=new Array(m+1).fill(0),way=new Array(m+1).fill(0);
  for(let i=1;i<=n;i++){
    p[0]=i;let j0=0;const minv=new Array(m+1).fill(Infinity),used=new Array(m+1).fill(false);
    do{
      used[j0]=true;const i0=p[j0];let delta=Infinity,j1=0;
      for(let j=1;j<=m;j++)if(!used[j]){
        const cur=cost[i0-1][j-1]-u[i0]-v[j];
        if(cur<minv[j]){minv[j]=cur;way[j]=j0;}
        if(minv[j]<delta){delta=minv[j];j1=j;}
      }
      for(let j=0;j<=m;j++)if(used[j]){u[p[j]]+=delta;v[j]-=delta;}else minv[j]-=delta;
      j0=j1;
    }while(p[j0]!==0);
    do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0!==0);
  }
  const assignment=new Array(n).fill(-1);
  for(let j=1;j<=m;j++)if(p[j]>0&&p[j]<=n)assignment[p[j]-1]=j-1;
  if(assignment.some((pi,si)=>pi<0||cost[si][pi]>=1e5))return null;
  const selected=assignment.map((pi,i)=>({...players[pi],slot:slots[i]}));
  const score=selected.reduce((sum,x)=>sum+x.avgRating,0);
  return {formation,score,players:selected};
}
function teamOfSeason(playerStats){
  let best=null;
  for(const [formation,slots] of Object.entries(TOTS_FORMATIONS)){
    const candidate=bestTotsForFormation(playerStats,formation,slots);
    if(candidate&&(!best||candidate.score>best.score+1e-9))best=candidate;
  }
  if(!best)return {formation:'XI',players:[]};
  return {formation:best.formation,players:best.players.map(({slot,playerId,player,managerId,managerName,deployedSlot,avgRating,goals,assists,saves})=>({slot,playerId,player,managerId,managerName,deployedSlot,avgRating,goals,assists,saves}))};
}
function leaderboards(playerStats){
  const take=fn=>[...playerStats].sort(fn).slice(0,10);
  return {
    goals:take((a,b)=>b.goals-a.goals||b.assists-a.assists||b.avgRating-a.avgRating||a.player.localeCompare(b.player)),
    assists:take((a,b)=>b.assists-a.assists||b.goals-a.goals||b.avgRating-a.avgRating||a.player.localeCompare(b.player)),
    saves:[...playerStats].filter(p=>p.deployedSlot==='GK').sort((a,b)=>b.saves-a.saves||b.avgRating-a.avgRating||a.player.localeCompare(b.player)).slice(0,10),
    rating:take((a,b)=>b.avgRating-a.avgRating||b.goals+b.assists-(a.goals+a.assists)||a.player.localeCompare(b.player))
  };
}

function simulateCompetition(teamInputs,{matchFn=simulateMatch,skipPlayerStats=false}={}){
  const teams=teamInputs.map(t=>({...t,assessment:t.assessment}));
  const schedule=scheduleFor(teams);
  const matches=[];
  const gameweeks=[];
  const progressTables=[];
  let matchNumber=1;
  for(const gw of schedule){
    const gwMatches=gw.fixtures.map(([h,a])=>({...matchFn(h,a),matchNumber:matchNumber++,gameweekNumber:gw.number}));
    matches.push(...gwMatches);
    gameweeks.push({number:gw.number,matches:gwMatches,byeIds:[...(gw.byeIds||[])]});
    progressTables.push(tableFromResults(teams,matches));
  }
  const table=tableFromResults(teams,matches);
  let tied=tiedAtTopAfterAllCriteria(table,matches);
  const playoffs=[];
  let championId=table[0]?.id||null;
  if(tied.length>1){
    // Rare final tiebreak: neutral knockout. If 3+ somehow remain identical, a small playoff bracket decides it on the pitch.
    let pool=tied.map(id=>teams.find(t=>t.id===id)).filter(Boolean);
    while(pool.length>1){
      const next=[];
      for(let i=0;i<pool.length;i+=2){
        if(i===pool.length-1){next.push(pool[i]);continue;}
        const match=matchFn(pool[i],pool[i+1],{neutral:true,knockout:true});
        match.tiebreak=true;playoffs.push(match);
        next.push(teams.find(t=>t.id===match.winnerId));
      }
      pool=next;
    }
    championId=pool[0]?.id||championId;
  }
  const playerStats=skipPlayerStats?[]:aggregatePlayerStats(teams,matches);
  return {matches,gameweeks,progressTables,table,playoffs,championId,playerStats,leaderboards:skipPlayerStats?{}:leaderboards(playerStats),teamOfSeason:skipPlayerStats?null:teamOfSeason(playerStats)};
}

module.exports={qualityFor,getProfile,positionalFit,assessLineup,publicAssessment,simulateCompetition,performanceRatings,playerOfMatch};
